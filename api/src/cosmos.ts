import { CosmosClient, type Container } from '@azure/cosmos';

let container: Container | null = null;

export function isConfigured(): boolean {
  return Boolean(process.env.COSMOS_ENDPOINT && process.env.COSMOS_KEY);
}

/** The items container. Configured through the Static Web App's application settings. */
export function itemsContainer(): Container {
  if (container) return container;
  const endpoint = process.env.COSMOS_ENDPOINT;
  const key = process.env.COSMOS_KEY;
  if (!endpoint || !key) throw new Error('Cosmos DB is not configured.');
  const client = new CosmosClient({ endpoint, key, userAgentSuffix: 'strudel-studio' });
  container = client.database(process.env.COSMOS_DATABASE || 'strudel').container(process.env.COSMOS_CONTAINER || 'items');
  return container;
}

/** Status code of a Cosmos DB error, or undefined for other errors. */
export function cosmosStatus(err: unknown): number | undefined {
  if (err && typeof err === 'object' && 'code' in err && typeof err.code === 'number') return err.code;
  if (err && typeof err === 'object' && 'statusCode' in err && typeof err.statusCode === 'number') return err.statusCode;
  return undefined;
}
