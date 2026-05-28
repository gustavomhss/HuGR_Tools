export interface MacieFindingItem { id: string; type: string; severity: string; category: string; count: number; }
export interface MacieFindingStats { totalFindings: number; bySeverity: Record<string, number>; }
