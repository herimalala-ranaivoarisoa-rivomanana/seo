import {
  GOOGLE_API_TIMEOUT_MS,
  GoogleApiError,
  defaultGoogleFetchFn,
  parseGoogleJson,
  type GoogleFetchFn,
} from "./types.js";

/**
 * Google OAuth 2.0 helpers for GSC/GA4 connections.
 * Client credentials come from server env (GOOGLE_CLIENT_ID/SECRET);
 * refresh tokens are exchanged automatically by sync processors and the
 * new access token is re-encrypted at rest by callers (ADR-009).
 */
export const GSC_SCOPES = ["https://www.googleapis.com/auth/webmasters.readonly"];
export const GA4_SCOPES = ["https://www.googleapis.com/auth/analytics.readonly"];

export interface GoogleOAuthConfig {
  clientId: string;
  clientSecret: string;
  redirectUri?: string;
  fetchFn?: GoogleFetchFn;
}

export interface GoogleTokenResponse {
  accessToken: string;
  refreshToken?: string;
  expiresAt: string;
  scope?: string;
}

export class GoogleOAuthClient {
  private readonly fetchFn: GoogleFetchFn;

  constructor(private readonly config: GoogleOAuthConfig) {
    this.fetchFn = config.fetchFn ?? defaultGoogleFetchFn;
  }

  isConfigured(): boolean {
    return Boolean(this.config.clientId?.trim() && this.config.clientSecret?.trim());
  }

  /** Builds the consent URL (offline access + prompt=consent so a refresh token is issued). */
  buildAuthorizeUrl(scopes: string[], state?: string): string {
    if (!this.isConfigured()) {
      throw new GoogleApiError("Google OAuth client credentials are not configured (GOOGLE_CLIENT_ID/SECRET)");
    }
    const params = new URLSearchParams({
      client_id: this.config.clientId,
      redirect_uri: this.config.redirectUri ?? "",
      response_type: "code",
      scope: scopes.join(" "),
      access_type: "offline",
      prompt: "consent",
      include_granted_scopes: "true",
      ...(state ? { state } : {}),
    });
    return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
  }

  /** Exchanges an authorization code for tokens. */
  async exchangeCode(code: string): Promise<GoogleTokenResponse> {
    return this.tokenRequest({
      code,
      grant_type: "authorization_code",
      redirect_uri: this.config.redirectUri ?? "",
    });
  }

  /** Refreshes an access token from a stored refresh token. */
  async refreshAccessToken(refreshToken: string): Promise<GoogleTokenResponse> {
    return this.tokenRequest({
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    });
  }

  private async tokenRequest(form: Record<string, string>): Promise<GoogleTokenResponse> {
    if (!this.isConfigured()) {
      throw new GoogleApiError("Google OAuth client credentials are not configured (GOOGLE_CLIENT_ID/SECRET)");
    }
    const body = new URLSearchParams({
      client_id: this.config.clientId,
      client_secret: this.config.clientSecret,
      ...form,
    });
    const response = await this.fetchFn("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: body.toString(),
      signal: AbortSignal.timeout(GOOGLE_API_TIMEOUT_MS),
    });
    const data = (await parseGoogleJson(response, "Google OAuth")) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      scope?: string;
    };
    if (!data.access_token) throw new GoogleApiError("Google OAuth response did not contain an access token");
    const expiresInSeconds = data.expires_in ?? 3600;
    return {
      accessToken: data.access_token,
      ...(data.refresh_token ? { refreshToken: data.refresh_token } : {}),
      expiresAt: new Date(Date.now() + expiresInSeconds * 1000).toISOString(),
      ...(data.scope ? { scope: data.scope } : {}),
    };
  }
}
