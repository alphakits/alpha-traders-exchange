type Environment = Readonly<Record<string, string | undefined>>;

/** Host markers are never inferred from request headers. */
export function isRailwayEnvironment(env: Environment = process.env): boolean {
  return Boolean(env.RAILWAY_PROJECT_ID || env.RAILWAY_ENVIRONMENT_ID);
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
