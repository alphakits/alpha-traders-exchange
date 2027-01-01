type Environment = Readonly<Record<string, string | undefined>>;

/** Host markers are never inferred from request headers. */
export function isRailwayEnvironment(env: Environment = process.env): boolean {
  return Boolean(env.RAILWAY_PROJECT_ID || env.RAILWAY_ENVIRONMENT_ID);
}

/** A staged Railway upload may have no Git metadata. Never substitute a CI or preview revision. */
export function getDeploymentRevision(env: Environment = process.env): string | undefined {
  const revision = isRailwayEnvironment(env)
    ? env.RAILWAY_GIT_COMMIT_SHA
    : env.VERCEL_GIT_COMMIT_SHA ?? env.GITHUB_SHA;
  return revision && /^[0-9a-f]{7,64}$/i.test(revision) ? revision.slice(0, 12).toLowerCase() : undefined;
}

/** Unknown Railway stages retain preview restrictions until explicitly configured. */
export function getDeploymentEnvironment(env: Environment = process.env): string | undefined {
  if (isRailwayEnvironment(env)) {
    return env.ALPHA_DEPLOYMENT_ENV === "production" && !env.VERCEL && !env.VERCEL_ENV
      ? "production" : "preview";
  }
  return env.VERCEL_ENV;
}

/** Only the reviewed public HTTP edge is an authoritative Railway ingress. */
export function hasRailwayPublicIngress(env: Environment = process.env): boolean {
  return Boolean(env.RAILWAY_PROJECT_ID && env.RAILWAY_ENVIRONMENT_ID)
    && env.ALPHA_TRUSTED_INGRESS === "railway-public"
    && !env.VERCEL && !env.VERCEL_ENV;
}
