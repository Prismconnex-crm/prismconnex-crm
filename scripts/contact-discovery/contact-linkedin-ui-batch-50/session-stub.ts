// Verification-only stand-in for the session check, so the real route handler can be called in-process.
export async function getSessionPayload() { return { sub: "verification", email: "verification@local" }; }
