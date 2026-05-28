// Internal types for kinesis consumer status handler

export interface ConsumerSummary {
  name: string;
  arn: string;
  status: string;
  createdAt: string;
}

export interface ConsumerDetail {
  name: string;
  status: string;
  createdAt: string;
}
