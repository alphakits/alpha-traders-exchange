import {
  isNativeNotificationRevision,
  NATIVE_NOTIFICATION_STATE_BATCH_SIZE,
  NATIVE_WEB_BRIDGE_VERSION,
  type NativeNotificationStateReply,
  type NativeNotificationStateRequest,
} from "@alpha-traders/contracts";

export type PresentedNativeNotification = {
  request: { identifier: string; content: { data?: unknown } };
};

type PresentedIdentity = { identifier: string; userId: string; id: string; revision: string };
type Session = { userId: string; bridgeSessionId: string };
const MAX_PRESENTED = 100;
const STATE_TIMEOUT_MS = 5_000;

function presentedIdentity(notification: PresentedNativeNotification): PresentedIdentity | null {
  const data = notification.request.content.data;
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const { userId, notificationId, notificationRevision } = data as Record<string, unknown>;
  const identifier = notification.request.identifier;
  if (typeof identifier !== "string" || !identifier || identifier.length > 512
    || typeof userId !== "string" || !userId || userId.length > 160
    || typeof notificationId !== "string" || !notificationId || notificationId.length > 180
    || !isNativeNotificationRevision(notificationRevision)) return null;
  return { identifier, userId, id: notificationId, revision: notificationRevision };
}

function sameIdentity(first: PresentedIdentity, second: PresentedIdentity | null) {
  return second && first.identifier === second.identifier && first.userId === second.userId
    && first.id === second.id && first.revision === second.revision;
}

/**
 * A WebView read event is only a reason to recheck. Each OS card is matched to
 * a bounded snapshot, independently confirmed by the authenticated server, and
 * checked again immediately before its individual dismissal. Legacy payloads
 * without a full owner and revision deliberately remain untouched.
 */
export function createNativeNotificationReconciler(dependencies: {
  getPresented: () => Promise<PresentedNativeNotification[]>;
  dismiss: (identifier: string) => Promise<void>;
  sendStateRequest: (request: NativeNotificationStateRequest) => void;
  isActive: () => boolean;
  createRequestId: () => string;
}) {
  let session: Session | null = null;
  let epoch = 0;
  let task: Promise<void> | null = null;
  let rerun = false;
  let pending: {
    requestId: string;
    session: Session;
    epoch: number;
    finish: (reply: NativeNotificationStateReply | null) => void;
  } | null = null;

  const current = (scope: Session, startedEpoch: number) => epoch === startedEpoch
    && session?.userId === scope.userId && session.bridgeSessionId === scope.bridgeSessionId
    && dependencies.isActive();

  function invalidate() {
    epoch++;
    rerun = false;
    pending?.finish(null);
    pending = null;
  }

  function verify(scope: Session, startedEpoch: number, notificationIds: string[]) {
    return new Promise<NativeNotificationStateReply | null>((resolve) => {
      const requestId = dependencies.createRequestId();
      const timer = setTimeout(() => finish(null), STATE_TIMEOUT_MS);
      const finish = (reply: NativeNotificationStateReply | null) => {
        clearTimeout(timer);
        if (pending?.requestId === requestId) pending = null;
        resolve(reply);
      };
      pending = { requestId, session: scope, epoch: startedEpoch, finish };
      try {
        dependencies.sendStateRequest({
          type: "alpha.native.notification-state-request", version: NATIVE_WEB_BRIDGE_VERSION,
          ...scope, requestId, notificationIds,
        });
      } catch { finish(null); }
    });
  }

  async function reconcileSnapshot(scope: Session, startedEpoch: number) {
    try {
      const presented = await dependencies.getPresented();
      if (!current(scope, startedEpoch)) return;
      const snapshot: PresentedIdentity[] = [];
      const seen = new Set<string>();
      for (const notification of presented.slice(0, MAX_PRESENTED)) {
        const identity = presentedIdentity(notification);
        if (!identity || identity.userId !== scope.userId || seen.has(identity.identifier)) continue;
        seen.add(identity.identifier);
        snapshot.push(identity);
      }
      const ids = [...new Set(snapshot.map(item => item.id))];
      for (let offset = 0; offset < ids.length; offset += NATIVE_NOTIFICATION_STATE_BATCH_SIZE) {
        if (!current(scope, startedEpoch)) return;
        const batch = ids.slice(offset, offset + NATIVE_NOTIFICATION_STATE_BATCH_SIZE);
        const reply = await verify(scope, startedEpoch, batch);
        if (!current(scope, startedEpoch) || !reply) return;
        const readRevisions = new Map(reply.notifications
          .filter(item => batch.includes(item.id) && item.isRead)
          .map(item => [item.id, Date.parse(item.revision)]));
        for (const identity of snapshot) {
          const readRevision = readRevisions.get(identity.id);
          if (readRevision === undefined || Date.parse(identity.revision) > readRevision) continue;
          if (!current(scope, startedEpoch)) return;
          // Notification identifiers can be reused by a replacement. Re-read
          // before every dismiss; a newer revision must survive an old receipt.
          const latest = await dependencies.getPresented();
          if (!current(scope, startedEpoch)) return;
          const unchanged = latest.slice(0, MAX_PRESENTED).some(notification =>
            sameIdentity(identity, presentedIdentity(notification)));
          if (!unchanged) continue;
          await dependencies.dismiss(identity.identifier);
        }
      }
    } catch { /* OS/network failure never changes an in-app read or clears the tray. */ }
  }

  function reconcile(): Promise<void> {
    if (!session || !dependencies.isActive()) return Promise.resolve();
    if (task) { rerun = true; return task; }
    const scope = session;
    const startedEpoch = epoch;
    const next = reconcileSnapshot(scope, startedEpoch);
    task = next;
    void next.finally(() => {
      if (task !== next) return;
      task = null;
      if (rerun) {
        rerun = false;
        void reconcile();
      }
    });
    return next;
  }

  return {
    setSession(next: Session | null) {
      if (session?.userId === next?.userId && session?.bridgeSessionId === next?.bridgeSessionId) return;
      invalidate();
      session = next;
    },
    pause: invalidate,
    reconcile,
    requestReconciliation(scope: Session) {
      if (session?.userId === scope.userId && session.bridgeSessionId === scope.bridgeSessionId) void reconcile();
    },
    handleState(reply: NativeNotificationStateReply) {
      const request = pending;
      if (!request || reply.requestId !== request.requestId
        || reply.userId !== request.session.userId || reply.bridgeSessionId !== request.session.bridgeSessionId
        || !current(request.session, request.epoch)) return;
      request.finish(reply);
    },
    dispose() { invalidate(); session = null; },
  };
}
