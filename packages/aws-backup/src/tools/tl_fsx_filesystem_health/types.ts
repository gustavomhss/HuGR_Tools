// Internal types for FSx filesystem health handler

export interface FsxFilesystemRow {
  id: string;
  type: string;
  lifecycle: string;
  storageCapacityGB: number;
  storageType: string;
  creationTime: string;
}
