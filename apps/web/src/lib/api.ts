/**
 * Typed fetch client for the NestJS API (`/api/v1`).
 * Tokens live in localStorage (Phase 1); organization scope is sent via
 * `X-Organization-ID` and persisted by the organization switcher.
 */
const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000/api/v1";

const ACCESS_TOKEN_KEY = "seo.accessToken";
const REFRESH_TOKEN_KEY = "seo.refreshToken";
export const ORGANIZATION_ID_KEY = "seo.organizationId";

export interface UserProfile {
  id: string;
  email: string;
  name: string | null;
  image: string | null;
  emailVerified: string | null;
  organizations: Array<{
    id: string;
    name: string;
    slug: string;
    plan: string;
    role: string;
    permissions: string[];
  }>;
}

export interface OrganizationUsage {
  organizationId: string;
  projects: number;
  websites: number;
  pages: number;
  crawlSessions: number;
}

export interface ApiProblemBody {
  title?: string;
  detail?: string;
  errors?: Record<string, string[]>;
}

/** Reads the stored access token (client-only; `null` during SSR). */
export function getAccessToken(): string | null {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem(ACCESS_TOKEN_KEY);
}

/** Persists the token pair returned by auth endpoints. */
export function storeTokens(accessToken: string, refreshToken: string): void {
  window.localStorage.setItem(ACCESS_TOKEN_KEY, accessToken);
  window.localStorage.setItem(REFRESH_TOKEN_KEY, refreshToken);
}

/** Clears tokens and the selected organization (logout). */
export function clearSession(): void {
  window.localStorage.removeItem(ACCESS_TOKEN_KEY);
  window.localStorage.removeItem(REFRESH_TOKEN_KEY);
  window.localStorage.removeItem(ORGANIZATION_ID_KEY);
}

/** Returns the organization selected in the switcher, if any. */
export function getOrganizationId(): string | null {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem(ORGANIZATION_ID_KEY);
}

/** Persists the switcher selection. */
export function setOrganizationId(organizationId: string): void {
  window.localStorage.setItem(ORGANIZATION_ID_KEY, organizationId);
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getAccessToken();
  const organizationId = getOrganizationId();
  const headers = new Headers(init.headers);
  headers.set("content-type", "application/json");
  if (token) headers.set("authorization", `Bearer ${token}`);
  if (organizationId) headers.set("x-organization-id", organizationId);

  const response = await fetch(`${API_BASE_URL}${path}`, { ...init, headers });
  if (!response.ok) {
    let problem: ApiProblemBody = {};
    try {
      problem = (await response.json()) as ApiProblemBody;
    } catch {
      problem = {};
    }
    const fieldErrors = problem.errors ? Object.values(problem.errors).flat().join("; ") : "";
    const message = problem.detail || problem.title || fieldErrors || `Request failed (${response.status})`;
    throw new Error(message);
  }
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

/** POST JSON helper. */
export function apiPost<T>(path: string, body: unknown): Promise<T> {
  return request<T>(path, { method: "POST", body: JSON.stringify(body) });
}

/** GET helper. */
export function apiGet<T>(path: string): Promise<T> {
  return request<T>(path, { method: "GET" });
}

/** Current user profile + memberships (`GET /auth/me`). */
export function fetchMe(): Promise<UserProfile> {
  return apiGet<UserProfile>("/auth/me");
}

/** Tenant-scoped usage counters (`GET /organizations/:id/usage`). */
export function fetchOrganizationUsage(organizationId: string): Promise<OrganizationUsage> {
  return apiGet<OrganizationUsage>(`/organizations/${organizationId}/usage`);
}
