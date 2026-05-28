// Internal types for EBS volume health

export interface VolumeFinding {
  severity: string;
  volumeId: string;
  finding: string;
}
