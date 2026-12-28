import type { InternalAxiosRequestConfig } from "axios";
import umami from "./umami.ts";
import { isJorfUrl, JORF_ORIGIN, jorfGet } from "./jorf/client.ts";
import { TtlCache } from "./jorf/cache.ts";

// Extend the InternalAxiosRequestConfig with the res field
interface CustomInternalAxiosRequestConfig extends InternalAxiosRequestConfig {
  res?: {
    responseUrl?: string;
  };
}

interface JORFSearchItemRaw {
  prenom?: string;
  nom?: string;
}

interface Person {
  prenom: string;
  nom: string;
}

interface Organisation {
  name: string;
  id: WikidataId;
}

type JORFSearchResponse = null | string | JORFSearchItemRaw[];

type WikidataId = string;

const HOUR = 60 * 60 * 1000;

const CACHE_OPTIONS = {
  ttlMs: 6 * HOUR,
  staleMs: 7 * 24 * HOUR,
  negativeTtlMs: HOUR,
  maxEntries: 5_000,
};

const isEmptyList = (items: unknown[]): boolean => items.length === 0;

const peopleCache = new TtlCache<Person[]>(CACHE_OPTIONS, isEmptyList);
const tagCache = new TtlCache<Person[]>(CACHE_OPTIONS, isEmptyList);
const organisationCache = new TtlCache<Organisation[]>(
  CACHE_OPTIONS,
  isEmptyList,
);

/**
 * The first person cited under a name, or an empty list when there is none.
 *
 * Rejects with an UpstreamUnavailableError when JORFSearch cannot answer, as
 * do the other lookups.
 */
export async function callJORFSearchPeople(
  peopleName: string,
): Promise<Person[]> {
  const cleaned = cleanPeopleNameJORFURL(peopleName);
  if (cleaned.length === 0) return [];

  return peopleCache.get(cleaned, async () => {
    umami.log({ event: "/jorfsearch-request-people" });
    const res1 = await jorfGet<JORFSearchResponse>(
      encodeURI(`${JORF_ORIGIN}/name/${cleaned}?format=JSON`),
    );
    if (res1 === null) return [];
    if (typeof res1.data !== "string") return firstPerson(res1.data);

    // A name with its parts inverted or badly formatted is redirected to a web
    // page, whose address holds the correct name.
    const request = res1.request as CustomInternalAxiosRequestConfig;
    const responseUrl = request.res?.responseUrl;
    if (responseUrl === undefined || !isJorfUrl(responseUrl)) return [];

    umami.log({ event: "/jorfsearch-request-people-formatted" });
    const res2 = await jorfGet<JORFSearchResponse>(
      responseUrl.endsWith("?format=JSON")
        ? responseUrl
        : `${responseUrl}?format=JSON`,
    );
    return res2 === null ? [] : firstPerson(res2.data);
  });
}

/** The first person cited for a function tag, or an empty list. */
export async function callJORFSearchTag(tag: string): Promise<Person[]> {
  return tagCache.get(tag, async () => {
    umami.log({ event: "/jorfsearch-request-tag" });
    const res = await jorfGet<JORFSearchResponse>(
      encodeURI(`${JORF_ORIGIN}/tag/${tag}?format=JSON`),
    );
    return res === null ? [] : firstPerson(res.data);
  });
}

export function cleanPeopleNameJORFURL(input: string): string {
  if (!input) return "";

  // 1. Trim & lowercase
  let out = input.trim().toLowerCase();

  // 2. Strip common Western diacritics in one shot
  out = out.replace(/[\u0300-\u036f]/g, ""); // remove combining marks

  // 3. Capitalise first letter after start, space, hyphen or apostrophe
  //    - keeps the delimiter (p1) and upper-cases the following char (p2)
  out = out.replace(/(^|[\s\-'])\p{L}/gu, (m) => m.toUpperCase());

  out = out.replace(/[()]/g, "");

  return out;
}

export async function callJORFSearchOrganisationByWikidataId(
  wikidataId: WikidataId,
): Promise<Organisation[]> {
  return organisationCache.get(wikidataId, async () => {
    umami.log({ event: "/jorfsearch-request-organisation" });
    const res = await jorfGet<Organisation[]>(
      encodeURI(`${JORF_ORIGIN}/wikidata/contains?ids[]=${wikidataId}`),
    );
    return res !== null && Array.isArray(res.data) ? res.data : [];
  });
}

/**
 * Tag answers list thousands of people, so only the part the pages use is kept
 * in the cache.
 */
function firstPerson(data: JORFSearchResponse): Person[] {
  if (!Array.isArray(data)) return [];
  for (const { prenom, nom } of data)
    if (prenom != undefined && nom != undefined) return [{ prenom, nom }];
  return [];
}
