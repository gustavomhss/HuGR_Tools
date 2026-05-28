import { describe, it, expect, vi, afterEach } from "vitest";
import { serviceCatalogPortfolioHandler } from "./handler.js";

vi.mock("@aws-sdk/client-service-catalog", () => ({
  ServiceCatalogClient: vi.fn(function () {}),
  ListPortfoliosCommand: vi.fn(function () {}),
  SearchProductsAsAdminCommand: vi.fn(function () {}),
}));

function makeCtx() {
  return {
    provider: {
      cloudformation: { send: vi.fn() },
      servicecatalog: { send: vi.fn() },
      support: { send: vi.fn() },
    },
    user: { id: "test", tier: "enterprise" },
  } as any;
}

describe("serviceCatalogPortfolioHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("lists all portfolios", async () => {
    const ctx = makeCtx();
    ctx.provider.servicecatalog.send.mockResolvedValueOnce({
      PortfolioDetails: [
        { Id: "port-001", DisplayName: "Infrastructure", ProviderName: "Platform Team", CreatedTime: new Date("2026-01-01"), Description: "Core infrastructure products" },
        { Id: "port-002", DisplayName: "Applications", ProviderName: "App Team", CreatedTime: new Date("2026-02-01"), Description: "Application templates" },
      ],
    });

    const result = await serviceCatalogPortfolioHandler({}, ctx);
    expect(result.content).toContain("Infrastructure");
    expect(result.content).toContain("Applications");
    expect(result.content).toContain("2");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("lists products in a specific portfolio", async () => {
    const ctx = makeCtx();
    ctx.provider.servicecatalog.send.mockResolvedValueOnce({
      ProductViewDetails: [
        { ProductViewSummary: { ProductId: "prod-001", Name: "VPC Template", Type: "CLOUD_FORMATION_TEMPLATE", Owner: "Platform", Distributor: "Internal" } },
        { ProductViewSummary: { ProductId: "prod-002", Name: "ECS Cluster", Type: "CLOUD_FORMATION_TEMPLATE", Owner: "Platform", Distributor: "Internal" } },
      ],
    });

    const result = await serviceCatalogPortfolioHandler({ portfolio_id: "port-001" }, ctx);
    expect(result.content).toContain("VPC Template");
    expect(result.content).toContain("ECS Cluster");
  });

  it("throws noDataError when no portfolios", async () => {
    const ctx = makeCtx();
    ctx.provider.servicecatalog.send.mockResolvedValueOnce({ PortfolioDetails: [] });

    await expect(serviceCatalogPortfolioHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("throws noDataError when no products in portfolio", async () => {
    const ctx = makeCtx();
    ctx.provider.servicecatalog.send.mockResolvedValueOnce({ ProductViewDetails: [] });

    await expect(serviceCatalogPortfolioHandler({ portfolio_id: "port-empty" }, ctx)).rejects.toThrow("No data found");
  });
});
