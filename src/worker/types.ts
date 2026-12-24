import type { OrgRole, User } from '@shared/types';

export interface Env {
  DB: D1Database;
  APP_KV: KVNamespace;
  RECEIPTS_R2?: R2Bucket;
  ORG_SYNC_ROOM: DurableObjectNamespace;
  ASSETS?: Fetcher;
}

export interface AppVariables {
  user: User;
  sessionToken: string;
  orgRole?: OrgRole;
  orgId?: string;
}
