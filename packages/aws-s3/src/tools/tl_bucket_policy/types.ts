// Internal types for bucket policy
export interface PolicyStatement {
  effect: string;
  principal: string;
  action: string;
  resource: string;
  condition?: string;
}
