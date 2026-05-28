// Internal types for SageMaker notebook audit handler

export interface NotebookRow {
  name: string;
  status: string;
  instanceType: string;
  directInternetAccess: string;
  rootAccess: string;
  creationTime: string;
}
