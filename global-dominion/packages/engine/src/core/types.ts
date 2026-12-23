export * from '@gd/shared';
import type { Query, QueryType } from '@gd/shared';
export type QueryOf<T extends QueryType> = Extract<Query, { type: T }>;
