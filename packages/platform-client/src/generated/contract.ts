// GENERADO por packages/platform-client/scripts/generate.mjs desde contract/openapi.json. No editar a mano.
// repo: danil-labs/danil-contracts; commit: 1c7d16850dc084dd5afab6bc0ca1e4d2b888150b; path: platform/openapi.json; billing-v2: platform/billing-v2/openapi/public.openapi.json platform/billing-v2/schemas/common.v1.schema.json (commit aaa19d49921937c08be430025f38dd460162096a; copiados en contract/billing-v2/)
// source: ../../contract/openapi.json

/** sha256 del openapi.json vendorizado (R7): si no coincide, se regenera. */
export const CONTRACT_HASH = "c36f5be535e4039c944596a11ea5c96b5c2f9e32054f1d08c86319fd9606bf00";
export const CONTRACT_VERSION = "0.1.0-draft";

/** Método y ruta de cada operación generada. */
export const OPERATIONS = {
  getMe: { method: "GET", path: "/v1/identity/me" },
  getOrganizations: { method: "GET", path: "/v1/identity/organizations" },
  selectOrganization: { method: "POST", path: "/v1/identity/organizations/select" },
  getWorkspaces: { method: "GET", path: "/v1/workspaces" },
  selectWorkspace: { method: "POST", path: "/v1/workspaces/select" },
  getMachines: { method: "GET", path: "/v1/machines" },
  getMachine: { method: "GET", path: "/v1/machines/{id}" },
  startMachine: { method: "POST", path: "/v1/machines/{id}/start" },
  stopMachine: { method: "POST", path: "/v1/machines/{id}/stop" },
  createMachineTicket: { method: "POST", path: "/v1/machines/{id}/tickets" },
  getOperation: { method: "GET", path: "/v1/operations/{id}" },
  listCredentialProviders: { method: "GET", path: "/v1/credentials/providers" },
  connectCredentialProvider: { method: "POST", path: "/v1/credentials/providers/{provider}/connections" },
  disconnectCredentialProvider: { method: "DELETE", path: "/v1/credentials/providers/{provider}/connections/me" },
  getWorkspaceAccounts: { method: "GET", path: "/v1/credentials/workspaces/{workspace_id}/accounts" },
  putWorkspaceAccount: { method: "PUT", path: "/v1/credentials/workspaces/{workspace_id}/accounts" },
  deleteWorkspaceAccount: { method: "DELETE", path: "/v1/credentials/workspaces/{workspace_id}/accounts/{credential_id}" },
  removeWorkspaceAccountMachine: { method: "DELETE", path: "/v1/credentials/workspaces/{workspace_id}/accounts/{credential_id}/machines/{machine_id}" },
  restoreWorkspaceAccountMachine: { method: "POST", path: "/v1/credentials/workspaces/{workspace_id}/accounts/{credential_id}/machines/{machine_id}/restore" },
  getGithubConnection: { method: "GET", path: "/v1/credentials/github" },
  disconnectGithub: { method: "DELETE", path: "/v1/credentials/github" },
  authorizeGithub: { method: "POST", path: "/v1/credentials/github/authorize" },
  listGithubAccounts: { method: "GET", path: "/v1/credentials/github/accounts" },
  deleteGithubAccount: { method: "DELETE", path: "/v1/credentials/github/accounts/{credential_id}" },
  setDefaultGithubAccount: { method: "PUT", path: "/v1/credentials/github/accounts/{credential_id}/default" },
  getWorkspaceGithub: { method: "GET", path: "/v1/credentials/workspaces/{workspace_id}/github" },
  putWorkspaceGithub: { method: "PUT", path: "/v1/credentials/workspaces/{workspace_id}/github" },
} as const;

/** sha256 de billing-v2 (public.openapi.json y luego common.v1.schema.json); si no coincide, se regenera. */
export const BILLING_CONTRACT_HASH = "36d26beb1b2af51faa7df5595ce44272373eea5395abfb6ab33bd016f1a79737";
export const BILLING_CONTRACT_VERSION = "2.15.0-draft";

/** Método y ruta de cada operación de billing-v2 generada. */
export const BILLING_OPERATIONS = {
  getCatalog: { method: "GET", path: "/v1/billing/catalog" },
  getOrganizationBilling: { method: "GET", path: "/v1/billing/organization" },
  createCheckoutSession: { method: "POST", path: "/v1/billing/checkout-sessions" },
  getCheckoutSession: { method: "GET", path: "/v1/billing/checkout-sessions/{checkout_id}" },
  getPaymentLink: { method: "GET", path: "/v1/billing/payment-links/{payment_link_id}" },
  openPaymentLink: { method: "POST", path: "/v1/billing/payment-links/{payment_link_id}/checkout" },
  createPortalSession: { method: "POST", path: "/v1/billing/portal-sessions" },
  getCreditBalance: { method: "GET", path: "/v1/credits/balance" },
  listCreditTransactions: { method: "GET", path: "/v1/credits/transactions" },
  createCreditPurchase: { method: "POST", path: "/v1/credits/purchases" },
  getCreditPurchase: { method: "GET", path: "/v1/credits/purchases/{purchase_id}" },
} as const;
