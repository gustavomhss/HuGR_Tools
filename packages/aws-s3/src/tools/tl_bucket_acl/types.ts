// Internal types for bucket ACL
export interface AclGrant {
  grantee: string;
  granteeType: string;
  permission: string;
}
