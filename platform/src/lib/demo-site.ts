/** True only on the test site, which holds made-up data. Set DEPLOYMENT_PURPOSE=demo there and nowhere else. */
export function isDemoSite(env: Record<string, string | undefined> = process.env) {
  return env.DEPLOYMENT_PURPOSE?.trim().toLowerCase() === "demo";
}
