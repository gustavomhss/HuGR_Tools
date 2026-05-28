// Internal types for function URL exposure
export interface UrlExposure {
  functionName: string;
  url: string;
  authType: string;
  invokeMode: string;
  corsOrigins: string;
  isPublic: boolean;
}
