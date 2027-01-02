import { Client } from '@elastic/elasticsearch';
import type { Customer, Job } from './jobs.js';

export interface JobDoc {
  tenant_id: string;
  title: string;
  notes: string;
  customer_name: string;
  address: string;
  status: string;
  scheduled_start: string;
}

export class JobSearch {
  constructor(
    private readonly es: Client,
    private readonly index: string,
  ) {}

  static connect(url: string, index: string): JobSearch {
    return new JobSearch(new Client({ node: url }), index);
  }

  async ensureIndex(): Promise<void> {
    if (!(await this.es.indices.exists({ index: this.index }))) await this.createIndex();
    // Wait until the index can take writes, so the first bulk does not time out.
    await this.es.cluster.health({ index: this.index, wait_for_status: 'yellow', timeout: '30s' });
  }

  private async createIndex(): Promise<void> {
    await this.es.indices.create({
      index: this.index,
      settings: { number_of_shards: 1, analysis: { analyzer: { folded: { type: 'custom', tokenizer: 'standard', filter: ['lowercase', 'asciifolding'] } } } },
      mappings: {
        dynamic: 'strict',
        properties: {
          tenant_id: { type: 'keyword' },
          title: { type: 'text', analyzer: 'folded' },
          notes: { type: 'text', analyzer: 'folded' },
          customer_name: { type: 'text', analyzer: 'folded' },
          address: { type: 'text', analyzer: 'folded' },
          status: { type: 'keyword' },
          scheduled_start: { type: 'date' },
        },
      },
    });
  }

  static toDoc(job: Job, customer: Customer | undefined): JobDoc {
    return {
      tenant_id: job.tenantId,
      title: job.title,
      notes: job.notes,
      customer_name: customer?.name ?? '',
      address: customer?.address ?? '',
      status: job.status,
      scheduled_start: job.scheduledStart.toISOString(),
    };
  }

  async upsertMany(docs: { id: string; version: number; doc: JobDoc }[]): Promise<void> {
    if (docs.length === 0) return;
    const res = await this.es.bulk({
      refresh: false,
      // The job's own version travels along: with two workers, the one that read the job earlier can
      // write later, and Elasticsearch then keeps the newer copy instead of going back.
      operations: docs.flatMap(({ id, version, doc }) => [{ index: { _index: this.index, _id: id, version, version_type: 'external_gte' as const } }, doc]),
    });
    const failed = res.items.find((i) => i.index?.error && i.index.status !== 409);
    if (failed) throw new Error(`bulk index failed: ${failed.index?.error?.reason ?? 'unknown'}`);
  }

  /**
   * Returns matching job ids for one tenant, best first. Callers load the
   * jobs from Postgres under RLS, so the database stays the source of truth.
   */
  async search(tenantId: string, text: string, limit: number): Promise<string[]> {
    const res = await this.es.search<JobDoc>({
      index: this.index,
      size: Math.min(Math.max(limit, 1), 50),
      _source: false,
      query: {
        bool: {
          filter: [{ term: { tenant_id: tenantId } }],
          must: [
            {
              multi_match: {
                query: text,
                fields: ['title^3', 'customer_name^2', 'address', 'notes'],
                fuzziness: 'AUTO',
                operator: 'and',
              },
            },
          ],
        },
      },
    });
    return res.hits.hits.map((h) => h._id).filter((id): id is string => typeof id === 'string');
  }

  async refresh(): Promise<void> {
    await this.es.indices.refresh({ index: this.index });
  }

  async ping(): Promise<boolean> {
    return this.es.ping();
  }
}
