import { Types } from 'mongoose';
import { Work, IWork, WorkStatus } from '../models/work.model';
import { Tag } from '../models/tag.model';
import { GovSite } from '../models/govSite.model';
import { AppError } from '../utils/AppError';
import { buildThaiSearchRegex, splitSearchTerms } from '../utils/thaiSearch';
import { env } from '../config/env';

// Every search query carries a time limit (ASVS V15.2.2): a pathological search
// is stopped by MongoDB itself after SEARCH_MAX_TIME_MS and answered 503 (see
// error.middleware.ts) instead of tying up the database for everyone else.
const searchTimeLimit = (): number => env.SEARCH_MAX_TIME_MS;

// Best-effort full-text + facet query against a plain Mongo instance -- NOT
// MongoDB Atlas Search. Atlas Search ($search/$searchMeta over an Atlas
// Search index) requires an actual Atlas cluster, which this project isn't
// pointed at yet (local Backend/.env uses a self-hosted mongo). Once an
// Atlas connection string is available, swap the $or/regex block below for
// a $search aggregation stage (autocomplete/text operator on title +
// description, facet collectors on status/siteId/tags) -- the filter shape
// (ListWorksFilter) and paginated response shape are kept stable so that
// swap doesn't ripple into the controller or the frontend.
export interface ListWorksFilter {
  siteId?: string;
  status?: WorkStatus;
  // One or more Tag ObjectIds, comma-separated. Tags of the SAME facet (two
  // categories) match any of them; tags of DIFFERENT facets (a method AND a
  // category) must all be matched -- see tagConditions.
  tag?: string;
  // Free-text query: words separated by spaces, ALL of which must match the title,
  // the description (the TOR summary) or the agency (government site / agency tag).
  q?: string;
  budgetMin?: number; // baht, inclusive; a work with no price never matches a budget filter
  budgetMax?: number;
  // The publish-date range, YYYY-MM-DD, inclusive, read as Bangkok days (a work
  // with no publish date never matches).
  publishedFrom?: string;
  publishedTo?: string;
  fiscalYear?: number; // ปีงบประมาณ, Buddhist Era (e.g. 2569)
  sort?: 'date' | 'budget-asc' | 'budget-desc' | 'deadline' | 'deadline-desc';
  page?: number;
  pageSize?: number;
}

export interface ListWorksResult {
  items: IWork[];
  total: number;
  page: number;
  pageSize: number;
}

// Every sort ends in _id: works that tie on the sort field (the same budget, the
// same publish day) would otherwise come back in an unspecified order that can
// differ between two pages of the same search, so a work could appear on two
// pages and another on none.
const SORTS: Record<NonNullable<ListWorksFilter['sort']>, Record<string, 1 | -1>> = {
  date: { pubDate: -1, createdAt: -1, _id: -1 },
  'budget-desc': { budget: -1, _id: -1 },
  'budget-asc': { budget: 1, _id: 1 },
  deadline: { deadlineAt: 1, _id: 1 },
  'deadline-desc': { deadlineAt: -1, _id: -1 }
};

const POPULATE_SITE = { path: 'siteId', select: 'name shortCode' };
const POPULATE_TAGS = { path: 'tags', select: 'name facet' };

interface SortGroup {
  filter: Record<string, unknown>;
  sort: Record<string, 1 | -1>;
}

// Some sorts must put one kind of work first and push the rest to the end
// (works with no price; works with no deadline). A single find() can't sort
// "these, then those" -- Mongo sorts a missing field lowest -- so the page
// window is split across two queries: `first` is paged through, then `rest`
// takes over where it runs out.
async function listWorksInTwoGroups(
  query: Record<string, unknown>,
  first: SortGroup,
  rest: SortGroup,
  page: number,
  pageSize: number
): Promise<ListWorksResult> {
  // $and (not a spread): a group's own $or / $and must sit NEXT TO the caller's
  // (the free-text search is an $or, the tag filter an $and), never replace it.
  const firstQuery = { $and: [query, first.filter] };
  const restQuery = { $and: [query, rest.filter] };
  const [firstTotal, restTotal] = await Promise.all([
    Work.countDocuments(firstQuery).maxTimeMS(searchTimeLimit()),
    Work.countDocuments(restQuery).maxTimeMS(searchTimeLimit())
  ]);

  const skip = (page - 1) * pageSize;
  const items: IWork[] = [];

  if (skip < firstTotal) {
    items.push(
      ...(await Work.find(firstQuery)
        .maxTimeMS(searchTimeLimit())
        .sort(first.sort)
        .skip(skip)
        .limit(pageSize)
        .select('-excludedTags')
        .populate(POPULATE_SITE)
        .populate(POPULATE_TAGS))
    );
  }

  const remaining = pageSize - items.length;
  if (remaining > 0) {
    items.push(
      ...(await Work.find(restQuery)
        .maxTimeMS(searchTimeLimit())
        .sort(rest.sort)
        .skip(Math.max(0, skip - firstTotal))
        .limit(remaining)
        .select('-excludedTags')
        .populate(POPULATE_SITE)
        .populate(POPULATE_TAGS))
    );
  }

  return { items, total: firstTotal + restTotal, page, pageSize };
}

// "Budget: low to high" must not start with the works that have NO price --
// they'd float to the top looking like the cheapest. Priced works first
// (ascending), then the unpriced ones (newest first).
function listWorksPricedFirst(query: Record<string, unknown>, page: number, pageSize: number): Promise<ListWorksResult> {
  return listWorksInTwoGroups(
    query,
    { filter: { budget: { $gt: 0 } }, sort: { budget: 1, _id: 1 } },
    { filter: { budget: { $not: { $gt: 0 } } }, sort: SORTS.date },
    page,
    pageSize
  );
}

// Works can still be bid on are listed first -- the one closing soonest at the
// top (direction 1), or the one closing furthest away (-1); everything else --
// no deadline stated, or already closed -- follows, newest first. A cancelled or
// awarded work is never "upcoming" even if the date it once had is still ahead
// (unless the user filtered to that status).
function listWorksByDeadline(query: Record<string, unknown>, page: number, pageSize: number, direction: 1 | -1): Promise<ListWorksResult> {
  const now = new Date();
  const stillOpen = query.status ? {} : { status: { $nin: ['CANCELLED', 'AWARDED'] } };
  return listWorksInTwoGroups(
    query,
    { filter: { deadlineAt: { $gte: now }, ...stillOpen }, sort: { deadlineAt: direction, _id: direction } },
    // $not/$gte also matches a missing deadline, and an open-date one that is excluded above.
    { filter: { $or: [{ deadlineAt: { $not: { $gte: now } } }, ...(query.status ? [] : [{ status: { $in: ['CANCELLED', 'AWARDED'] } }])] }, sort: SORTS.date },
    page,
    pageSize
  );
}

// The tag filter is a faceted one: choosing two categories means "either",
// choosing a method AND a category means "both". (A single $in over every id
// would make adding a second facet WIDEN the results instead of narrowing them,
// which is how a method filter used next to a category filter looked broken.)
// Ids that aren't a real tag match nothing, as they always did.
async function tagConditions(rawIds: string[]): Promise<Record<string, unknown>[]> {
  const validIds = rawIds.filter(id => Types.ObjectId.isValid(id));
  const tags = validIds.length > 0 ? await Tag.find({ _id: { $in: validIds }, retired: false }, 'facet') : [];

  const byFacet = new Map<string, string[]>();
  const known = new Set<string>();
  for (const tag of tags) {
    known.add(tag._id.toString());
    byFacet.set(tag.facet, [...(byFacet.get(tag.facet) ?? []), tag._id.toString()]);
  }

  const conditions = [...byFacet.values()].map(ids => ({ tags: { $in: ids } }));
  if (rawIds.some(id => !known.has(id))) conditions.push({ tags: { $in: [] } });
  return conditions;
}

// Bangkok has no daylight saving, so a day is always +07:00.
const bangkokDayStart = (day: string): Date => new Date(`${day}T00:00:00.000+07:00`);
const DAY_MS = 24 * 60 * 60 * 1000;

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Government sites and agency tags whose NAME contains the word, so a search for
// an agency finds its works even when the title does not repeat the agency's
// name. Exact (case-insensitive) matching: these names are not stored in the
// normalized search form. Bounded, and the pattern is escaped user text.
async function agenciesMatching(word: RegExp): Promise<{ siteIds: Types.ObjectId[]; tagIds: Types.ObjectId[] }> {
  const [sites, tags] = await Promise.all([
    GovSite.find({ $or: [{ name: word }, { nameEn: word }, { shortCode: word }] }, '_id').limit(100).lean(),
    Tag.find({ facet: 'agency', retired: { $ne: true }, $or: [{ name: word }, { aliases: word }] }, '_id').limit(500).lean()
  ]);
  return { siteIds: sites.map(site => site._id), tagIds: tags.map(tag => tag._id) };
}

// One search word: matches the (normalized, typo-tolerant) search text, the
// title or description exactly -- the exact clauses cover works not yet
// backfilled with searchText -- or the work's agency.
async function wordCondition(word: string): Promise<Record<string, unknown>> {
  // One search word, escaped to a literal; a search is at most 200 characters and 8 words.
  // nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp
  const exact = new RegExp(escapeRegExp(word), 'iu');
  const { siteIds, tagIds } = await agenciesMatching(exact);
  return {
    $or: [
      { searchText: buildThaiSearchRegex(word) },
      { title: exact },
      { description: exact },
      ...(siteIds.length > 0 ? [{ siteId: { $in: siteIds } }] : []),
      ...(tagIds.length > 0 ? [{ tags: { $in: tagIds } }] : [])
    ]
  };
}

export async function listWorks(filter: ListWorksFilter = {}): Promise<ListWorksResult> {
  const page = Math.max(1, filter.page ?? 1);
  const pageSize = Math.min(50, Math.max(1, filter.pageSize ?? 20));

  // Customer requirement: a work explicitly marked 'not-related' by the
  // ingestion topic filter never appears on the public site. Anything else
  // (an explicit 'shown', or unset -- the filter was off, or this work
  // predates the feature) shows normally, so this never affects a
  // deployment that doesn't use the filter (see Work.ingestionRelevance).
  const query: Record<string, unknown> = { ingestionRelevance: { $ne: 'not-related' } };
  if (filter.siteId) query.siteId = filter.siteId;
  if (filter.status) query.status = filter.status;
  if (filter.fiscalYear !== undefined) query.fiscalYear = filter.fiscalYear;

  // Conditions that must ALL hold: the tag facets, then one per search word.
  const allOf: Record<string, unknown>[] = [];

  if (filter.tag) {
    const tagIds = filter.tag
      .split(',')
      .map(id => id.trim())
      .filter(Boolean);
    if (tagIds.length > 0) allOf.push(...(await tagConditions(tagIds)));
  }

  if (filter.budgetMin !== undefined || filter.budgetMax !== undefined) {
    query.budget = {
      ...(filter.budgetMin !== undefined ? { $gte: filter.budgetMin } : {}),
      ...(filter.budgetMax !== undefined ? { $lte: filter.budgetMax } : {})
    };
  }

  if (filter.publishedFrom !== undefined || filter.publishedTo !== undefined) {
    query.pubDate = {
      ...(filter.publishedFrom !== undefined ? { $gte: bangkokDayStart(filter.publishedFrom) } : {}),
      // through the END of the last day
      ...(filter.publishedTo !== undefined ? { $lt: new Date(bangkokDayStart(filter.publishedTo).getTime() + DAY_MS) } : {})
    };
  }

  if (filter.q) {
    // Thai has no spaces, so a space is the only sign of separate keywords:
    // "ถนน บางปะอิน" means a work about both, not that exact phrase. searchText
    // stores normalized Thai text for the typo-tolerant match.
    allOf.push(...(await Promise.all(splitSearchTerms(filter.q).map(wordCondition))));
  }

  if (allOf.length > 0) query.$and = allOf;

  // With a budget filter every match already has a price, so the plain sort
  // below is correct; without one, unpriced works must be pushed last.
  if (filter.sort === 'budget-asc' && filter.budgetMax === undefined && filter.budgetMin === undefined) {
    return listWorksPricedFirst(query, page, pageSize);
  }
  if (filter.sort === 'deadline' || filter.sort === 'deadline-desc') {
    return listWorksByDeadline(query, page, pageSize, filter.sort === 'deadline' ? 1 : -1);
  }

  const [items, total] = await Promise.all([
    Work.find(query)
      .maxTimeMS(searchTimeLimit())
      .sort(SORTS[filter.sort ?? 'date'])
      .skip((page - 1) * pageSize)
      .limit(pageSize)
      .select('-excludedTags')
      .populate(POPULATE_SITE)
      .populate(POPULATE_TAGS),
    Work.countDocuments(query).maxTimeMS(searchTimeLimit())
  ]);

  return { items, total, page, pageSize };
}

export interface FiscalYearOption {
  year: number;
  count: number;
}

// The fiscal years that actually have works, newest first -- what the website's
// ปีงบประมาณ filter offers (no empty choices).
export async function listFiscalYears(): Promise<FiscalYearOption[]> {
  const rows = await Work.aggregate<{ _id: number; count: number }>([
    { $match: { ingestionRelevance: { $ne: 'not-related' }, fiscalYear: { $exists: true, $ne: null } } },
    { $group: { _id: '$fiscalYear', count: { $sum: 1 } } },
    { $sort: { _id: -1 } }
  ]);
  return rows.map(row => ({ year: row._id, count: row.count }));
}

export async function getWorkById(id: string): Promise<IWork> {
  const work = await Work.findOne({ _id: id, ingestionRelevance: { $ne: 'not-related' } })
    .select('-excludedTags')
    .populate(POPULATE_SITE)
    .populate(POPULATE_TAGS);
  // Use Case 6.2.3, alternative flow "Work Not Found" -- the same answer whether the
  // id is unknown or the work is hidden from the public site.
  if (!work) throw AppError.notFound('This work is no longer available.');
  return work;
}
