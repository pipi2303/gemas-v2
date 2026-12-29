// Match the login paths in security.mjs. Only the owner can use email OTP.
export const platformMfaSql = "(secret IS NOT NULL OR (role='owner' AND NULLIF(otp_email,'') IS NOT NULL))"
