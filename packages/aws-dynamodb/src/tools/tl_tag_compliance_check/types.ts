export interface TagComplianceItem {
  tableName: string;
  tagCount: number;
  missingTags: string[];
  compliant: boolean;
}
