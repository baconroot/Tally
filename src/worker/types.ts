import type { ApiKeyPermission, OrgRole, User } from '@shared/types';

export interface Env {
  DB: D1Database;
  APP_KV: KVNamespace;
  RECEIPTS_R2?: R2Bucket;
  ORG_SYNC_ROOM: DurableObjectNamespace;
  ASSETS?: Fetcher;
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
  RESEND_API_KEY?: string;
  RESEND_FROM_EMAIL?: string;
}

export interface ApiKeyAuthContext {
  id: string;
  name: string;
  permission: ApiKeyPermission;
  allowedOrgIds: string[] | null;
}

export interface AppVariables {
  user: User;
  sessionToken: string;
  authType?: 'session' | 'api_key';
  apiKey?: ApiKeyAuthContext;
  orgRole?: OrgRole;
  orgId?: string;
}
