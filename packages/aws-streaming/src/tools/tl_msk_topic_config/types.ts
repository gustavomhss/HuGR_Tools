// Internal types for MSK topic config handler

export interface ConfigurationSummary {
  name: string;
  arn: string;
  description: string;
  latestRevision: number;
  kafkaVersions: string[];
}

export interface ConfigurationProperty {
  key: string;
  value: string;
}
