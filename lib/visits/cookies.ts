/** First-party cookie that recognises a returning browser (set by /api/visit, httpOnly, 400 days). */
export const VISITOR_COOKIE = "calix_vid";
/** Set from the admin ("Don't count this browser"): /api/visit records nothing from a browser with it. */
export const IGNORE_COOKIE = "calix_noa";
