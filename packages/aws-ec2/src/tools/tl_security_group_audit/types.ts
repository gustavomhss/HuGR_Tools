// Internal types for aws_ec2_security_group_audit.

export type SourceClass = "internet" | "wide_public" | "narrow_public" | "wide_private" | "narrow_private" | "sg_ref" | "cross_account_sg" | "prefix_list";
export type PortClass = "all_traffic" | "all_ports" | "admin" | "data" | "wide_range" | "range" | "web" | "icmp" | "other";
export type ExposureClass = "public_attached" | "private_attached" | "unattached";

export interface Traffic {
  observed: boolean | null;
  hits: number;
  distinct_sources: number;
  first_seen: string | null;
}

export interface RuleFinding {
  key: string;
  group_id: string;
  group_name: string;
  vpc_id: string | null;
  direction: "ingress" | "egress";
  protocol: string;
  from_port: number | null;
  to_port: number | null;
  source: string;
  source_class: SourceClass;
  port_class: PortClass;
  sensitive_ports: number[];
  /** 100 × source weight × port weight (rule as written). */
  intrinsic: number;
  /** intrinsic × exposure × traffic factor (as deployed). */
  risk: number;
  /** risk after the recommended fix. */
  residual_risk: number;
  severity: "critical" | "high" | "medium" | "low";
  permissive: boolean;
  exposure: ExposureClass;
  public_enis: string[];
  traffic: Traffic;
  fix: string;
}

export interface SgSummary {
  group_id: string;
  group_name: string;
  vpc_id: string | null;
  owner_id: string | null;
  is_default: boolean;
  attached_enis: number;
  public_enis: number;
  instances: string[];
  unused: boolean;
  rules: number;
  max_risk: number;
}

export interface CrossRef {
  from_group: string;
  to_group: string;
  to_account: string | null;
  peering: string | null;
  cross_account: boolean;
  stale: boolean;
}

export interface EniInfo {
  id: string;
  groups: string[];
  public_ip: string | null;
  instance_id: string | null;
  subnet_id: string | null;
  vpc_id: string | null;
  type: string;
}

export interface FlowRow {
  interfaceId: string;
  dstPort: number;
  hits: number;
  srcs: number;
  first_seen: string | null;
}

export interface SgAuditFindings {
  rules: RuleFinding[];
  security_groups: SgSummary[];
  unused_groups: string[];
  cross_references: CrossRef[];
  flow_logs: { coverage: "full" | "partial" | "none" | "skipped"; log_groups: string[]; eni_rows: number };
}
