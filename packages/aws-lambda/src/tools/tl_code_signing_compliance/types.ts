// Internal types for code signing compliance
export interface CodeSigningDetail {
  arn: string;
  id: string;
  description: string;
  enforcement: string;
  publishers: string[];
  functionArns: string[];
}
