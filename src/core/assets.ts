import files from 'virtual:assets';

const SET = new Set<string>(files);

export const hasAsset = (rel: string): boolean => SET.has(rel.replace(/^\/+/, ''));

export const assetUrl = (rel: string): string => import.meta.env.BASE_URL + 'assets/' + rel.replace(/^\/+/, '');

export const stageIds = (): string[] =>
  files.filter((f) => /^stages\/[^/]+\/stage\.json$/.test(f)).map((f) => f.split('/')[1]);
