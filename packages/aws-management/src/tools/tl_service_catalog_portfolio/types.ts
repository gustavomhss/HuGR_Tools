// Internal types for service catalog portfolio handler

export interface PortfolioRow {
  id: string;
  name: string;
  provider: string;
  description: string;
  createdAt: string;
}

export interface ProductRow {
  id: string;
  name: string;
  type: string;
  owner: string;
  distributor: string;
}
