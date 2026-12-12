export type LoginRequestResponse = { email: string; expires_in_minutes: number };

export type LatLon = { lat: number; lon: number };

export type Organization = {
  code: string;
  name: string;
  country_code: string;
  city: string;
  city_lat: number | null;
  city_lon: number | null;
  logo_url: string | null;
  /** Constituency of the French abroad the organization canvasses for ("7e circonscription"). */
  circonscription: number;
  circonscription_label: string | null;
  circonscription_number: number | null;
};

/** A constituency of the French abroad (site admins): its countries pick the default one of a new organization. */
export type Circonscription = {
  id: number;
  number: number;
  name: string;
  label: string;
  countries: string[];
  n_organizations?: number;
};

export type City = { name: string; region: string; country: string; country_code: string; lat: number; lon: number };

/** Fields sent to the API when a city is picked (country deduced from it). */
export type CityFields = Pick<Organization, "city" | "city_lat" | "city_lon" | "country_code">;

export type OrganizationAdmin = Organization & {
  n_members?: number;
  n_pending?: number;
  /** Voter list (LEC) the organization depends on (chosen by a site admin), and how far around its city. */
  voter_list: number | null;
  voter_list_name: string | null;
  /** Date of that LEC (from the consulate's file name, else its last import) and the imported file. */
  voter_list_date?: string | null;
  voter_list_filename?: string | null;
  voter_list_shared?: boolean;
  /** null: the city only (inside its OpenStreetMap boundary). */
  radius_km: number | null;
};

/** A LEC to pick when attaching one to an organization (site admins and GA responsables). */
export type VoterListChoiceItem = { id: number; name: string; list_date: string | null };

/** A consular voter list (LEC), shared by the organizations depending on it; managed by the site admins. */
export type VoterList = {
  id: number;
  name: string;
  country_code: string;
  created_at: string;
  /** Last successful import of its addresses (null: never imported). */
  imported_at: string | null;
  /** File of that import, e.g. "LEC-communiquee-BERLIN-20260508-1347.xls" ("" for older lists). */
  imported_filename: string;
  /** Month of the list (YYYY-MM-01): from the file name, else the import day; editable (null: never imported). */
  list_date: string | null;
  n_active: number;
  n_disabled: number;
  organizations: { code: string; name: string; city: string; logo_url: string | null }[];
};

export type Role = "militant" | "experienced" | "manager" | "circo_admin" | "admin";

export type User = {
  id: number;
  /** The account's creation, or the first door knocked with the old Telegram bot when earlier. */
  member_since: string;
  email: string;
  first_name: string;
  last_name: string;
  is_approved: boolean;
  suspended_at: string | null;
  is_staff: boolean;
  role: Role;
  can_canvass: boolean;
  can_validate: boolean;
  can_manage_organization: boolean;
  is_site_admin: boolean;
  /** Administers the constituency of their organization only (no Django admin, no switching). */
  is_circo_admin: boolean;
  /** Has the administration panel (site admin or circo admin). */
  is_administrator: boolean;
  organization: Organization | null;
  /** Site admins: the constituency the admin lists show. */
  /** App opened when tapping an address during a tour. */
  navigation_app: NavigationApp;
  /** Tour map: walking route along the streets, or straight lines between the doors. */
  route_display: RouteDisplay;
  /** Date the confidentiality agreement (RGPD) was accepted; null = to be asked before anything else. */
  confidentiality_accepted_at: string | null;
  /** Temporary member (one day of canvassing): no access after this moment. */
  access_until: string | null;
  /** Zones elsewhere opened by a site admin for some days (running or coming). */
  temporary_accesses: TemporaryAccess[];
  /** The current organization has an imported voter list (LEC). */
  has_voter_list: boolean;
};

/** Access to the addresses of a zone (circle around a place) for some days, given by a site admin. */
export type TemporaryAccess = {
  id: number;
  place: string;
  lat: number;
  lon: number;
  radius_km: number;
  voter_list: number;
  voter_list_name: string;
  /** YYYY-MM-DD, both included. */
  starts_on: string;
  ends_on: string;
  /** End of the access: the morning after `ends_on`, when the tours close. */
  ends_at: string;
  status: "upcoming" | "active" | "past";
  created_by_name: string | null;
  created_at: string;
  /** Shared by another member (null: given by a site admin). */
  shared_by: string | null;
  /** People the member shared it with. */
  shares: { id: number; name: string; email: string }[];
  /** Given by a site admin and not over: its member can share it. */
  can_share: boolean;
};

/** Any account of the site (site admins' "Utilisateurs"). */
export type SiteUser = {
  id: number;
  email: string;
  first_name: string;
  last_name: string;
  role: Role;
  is_approved: boolean;
  suspended_at: string | null;
  access_until: string | null;
  organization: string | null;
  organization_name: string | null;
  organization_logo_url: string | null;
  /** Code of the organization (link to its page). */
  organization_code?: string | null;
  date_joined: string;
  last_login: string | null;
  /** Temporary accesses running or coming. */
  n_accesses: number;
  /** Doors knocked in all (every election). */
  n_doors?: number;
};

/** A LEC with addresses in a zone. */
export type ZoneVoterList = { id: number; name: string; n_addresses: number; n_to_visit: number };

export type NavigationApp = "google" | "apple";
export type RouteDisplay = "street" | "straight";

export type Member = {
  id: number;
  email: string;
  first_name: string;
  last_name: string;
  role: Role;
  is_approved: boolean;
  /** Suspended by a responsable: listed with the members (to reactivate), not with the sign-ups. */
  suspended_at: string | null;
  /** Temporary member (one day of canvassing): no access after this moment; null = permanent. */
  access_until: string | null;
  organization: string | null;
  date_joined: string;
  last_login: string | null;
};

export type ResultValue =
  | "commitment_to_vote"
  | "good_conversation"
  | "not_interested"
  | "do_not_contact"
  | "address_to_retry"
  | "address_failure";

/** Only for "address_to_retry": leaflet left in the mailbox, or mailbox out of reach. */
export type AbsentDetail = "leaflet" | "mailbox_inaccessible";

export type AddressDTO = {
  id: number;
  address: string;
  zip_code: string;
  city: string;
  label: string;
  lat: number;
  lon: number;
  name?: string;
  first_name?: string;
  first_names?: string;
  birth_year?: number | null;
};

export type Stop = {
  id: number;
  position: number;
  result: ResultValue | null;
  absent_detail: AbsentDetail | null;
  visited_at: string | null;
  /** Last time this person was found absent in another tour. */
  /** Last time someone knocked at this door, in another tour (possibly for a past election). */
  last_visit: {
    at: string;
    by: string | null;
    result: ResultValue;
    detail: AbsentDetail | null;
    /** "pour l'élection consulaire 2026" */
    election: string | null;
    current_election: boolean;
  } | null;
  address: AddressDTO;
};

export type TourSummary = Record<ResultValue, number> & { total_success: number; not_visited: number };

export type Tour = {
  id: number;
  kind: "free" | "predefined";
  status: "draft" | "active" | "completed";
  area: { id: number; name: string } | null;
  start: LatLon;
  end: LatLon | null;
  radius_km: number | null;
  route: [number, number][] | null;
  route_distance_m: number | null;
  route_duration_s: number | null;
  route_approximate: boolean;
  too_many_addresses: boolean;
  created_at: string;
  started_at: string | null;
  ended_at: string | null;
  stops: Stop[];
  summary: TourSummary;
};

export type GeoJSONGeometry = { type: "Polygon" | "MultiPolygon"; coordinates: unknown };

/** A polling district (Wahlbezirk), as shown on maps and in lists. */
export type District = {
  id: number;
  code: string;
  name: string;
  score: number;
  geometry: GeoJSONGeometry;
  label: LatLon | null;
  /** Share of the organization's addresses inside that were visited at least once. */
  done_pct?: number;
  n_to_visit?: number;
};

/** Best districts to canvass, for prepared tours (militant·es). */
/** `n_total`: French voters of the current election in the district, `n_done`: those done. */
export type Area = District & { n_to_visit: number; done_pct: number; n_total: number; n_done: number };

export type ScoreCriterionKey = "party" | "abstention" | "age" | "density" | "social";
export type ScoreWeights = Record<ScoreCriterionKey, number>;

export type DistrictImport = {
  id: number;
  source: string;
  status: "pending" | "running" | "done" | "failed";
  message: string;
  report: {
    n_districts?: number;
    n_with_census?: number;
    n_without_results?: number;
    examples_without_results?: string[];
    n_results_without_district?: number;
    examples_results_without_district?: string[];
    n_with_social?: number;
    /** City pack: level of the zones and official sources. */
    level?: string;
    sources?: string[];
  };
  created_at: string;
  finished_at: string | null;
};

/** The zones' progress (% done) is the one of the current election, set by the site admins. */
export type ProgressElections = {
  /** Name of that election, null when none is current. */
  progress_election: string | null;
};

export type SocialUpload = {
  filename: string;
  /** What the figure is, as written in the file ("indicateur"). */
  indicator: string;
  date: string;
  uploaded_at: string;
  n_values: number;
};

export type SocialImportReport = {
  n_districts: number;
  n_with_social: number;
  n_in_file: number;
  indicator: string;
  date: string;
};

export type DistrictMap = ProgressElections & {
  /** Reference election of the score (votes), not the canvassing campaign. */
  election: string;
  /** `n_total`: French voters of the current election in the district, `n_done`: those done. */
  districts: (District & { done_pct: number; n_total: number; n_done: number })[];
  weights: ScoreWeights;
  criteria: { key: ScoreCriterionKey; label: string }[];
  import: DistrictImport | null;
  /** Social indicator uploaded by the responsables (kept when the pack is re-imported), null when none. */
  social_upload: SocialUpload | null;
  /** One-click imports of the cities with official open data, the organization's city first. */
  packs: CityPack[];
} & ReferenceParty;

/** The organization's party standing in for LFI, and its social indicator. */
export type ReferenceParty = {
  reference_party: string;
  /** Parties of the results whose votes are summed (several for joint lists). */
  reference_party_columns: string[];
  /** Parties found in the imported results, most voted first. */
  party_options: string[];
  social_label: string;
  social_higher_is_poorer: boolean;
};

export type DistrictDetail = District & ProgressElections & {
  done_pct: number;
  election: string;
  eligible: number | null;
  voters: number | null;
  valid: number | null;
  reference_party: string;
  reference_party_columns: string[];
  reference_votes: number | null;
  reference_pct: number | null;
  turnout_pct: number | null;
  parties: { name: string; votes: number; pct: number | null }[];
  area_km2: number;
  density: number | null;
  share_18_29: number | null;
  /** LFI vote expected from the age of the French voters of the list (0–1). */
  age_lfi_vote: number | null;
  share_65_plus: number | null;
  /** The organization's social indicator (share 0–1, rate or income), null without data. */
  social_label: string;
  social_value: number | null;
  score_parts: { key: ScoreCriterionKey; label: string; value: number | null; rank: number | null; weight: number }[];
  progress: DistrictProgress;
  /** Age of the French voters of the list living in the district (year of birth). */
  ages: { groups: { label: string; count: number }[]; unknown: number };
};

/** The organization's addresses (French voters on the list) in a district. */
export type DistrictProgress = {
  total: number;
  /** Still to do: nobody went yet (or mailbox inaccessible) + leaflet left but nobody met. */
  remaining: number;
  not_leafleted: number;
  leafleted: number;
  /** Remaining ones not in someone's tour right now (can go in a new tour). */
  to_visit: number;
  done: number;
  done_pct: number;
};

/** Zones of a city without organization, imported on a LEC by a site admin (for temporary accesses there). */
export type ZoneCity = {
  id: number;
  city: string;
  pack: string;
  pack_label: string;
  /** "bureaux de vote", "quartiers"… */
  level: string;
  election: string;
  n_districts: number;
  import: DistrictImport | null;
};

export type CityPack = {
  key: string;
  city: string;
  /** ISO country code. */
  country: string;
  election: string;
  /** "bureaux de vote", "quartiers", "arrondissements"… */
  level: string;
  description: string;
  sources: string[];
  label: string;
  /** The pack of the organization's city. */
  recommended: boolean;
};

/** Dots on the map only: no street address, no names. */
export type NearbyResponse = { total: number; truncated: boolean; addresses: { id: number; lat: number; lon: number }[] };

export type MyStats = {
  total_success: number;
  total_visits: number;
  by_result: Record<ResultValue, number>;
  tours_completed: number;
  rank: number;
  ranked_members: number;
};

export type MemberRankRow = { id: number; rank: number; name: string; organization: string; doors: number; is_me: boolean };

export type OrganizationRankRow = {
  id: number;
  rank: number;
  name: string;
  city: string;
  logo_url: string | null;
  members: number;
  doors: number;
  is_me: boolean;
};

/** Only the doors knocked for the current election count (`election`: its name, null when none is set). */
export type Leaderboard = { election: string | null } & (
  | { scope: "group" | "all"; rows: MemberRankRow[] }
  | { scope: "organizations"; rows: OrganizationRankRow[] }
);

export type OrganizationOverview = {
  total: number;
  doors_knocked: number;
  doors_by_result: Record<ResultValue, number>;
  /** Current election (the doors knocked only count its visits), null when none is set. */
  election: string | null;
  by_status: Record<
    "to_visit" | "planned" | "failure" | "commitment_to_vote" | "good_conversation" | "do_not_contact" | "not_interested",
    number
  >;
};

export type AddressCounts = { active: number; disabled: number };

export type ImportReport = {
  total: number;
  new: number;
  existing: number;
  reactivated: number;
  disabled: number;
  invalid: number;
  errors: string[];
  /** People whose address changed since the last list. */
  moved: number;
  /** Distinct addresses never located before (the slow part of the import). */
  to_geocode: number;
  /** People at an address the map never found (a previous import tried): left out again. */
  unlocated?: number;
  not_geocoded: number;
  not_geocoded_examples: string[];
  /** Why some addresses could not be sent to ArcGIS (service refused or unreachable). */
  geocoding_warnings?: string[];
  dry_run?: boolean;
  /** Dry run: where the file's people live, as far as known before geocoding ([lat, lon]). */
  points?: [number, number][];
  n_located?: number;
};

export type Election = {
  id: number;
  name: string;
  is_current: boolean;
  created_at: string;
  started_at: string | null;
  n_visits: number;
};

export type SiteElections = { elections: Election[]; to_reset: number };

/** Background import of the voter list (geocoding). */
export type AddressImportJob = {
  id: number;
  filename: string;
  status: "running" | "done" | "failed";
  message: string;
  report: Partial<ImportReport>;
  geocode_total: number;
  geocode_done: number;
  created_at: string;
  finished_at: string | null;
};

export type FreeTourPreview = {
  route: [number, number][];
  route_approximate: boolean;
  corridor: GeoJSONGeometry;
  n_addresses: number;
  max_stops: number;
};

/** One tour of the history (GET /tours/history/). */
export type TourHistoryItem = {
  /** Negative for an outing of the old Telegram bot (kind "bot"): rebuilt from its visits, cannot be opened. */
  id: number;
  kind: "free" | "predefined" | "bot";
  status: "active" | "completed";
  started_at: string;
  ended_at: string | null;
  user: { id: number; name: string };
  organization: { code: string; name: string };
  area: string | null;
  city: string;
  n_stops: number;
  doors: number;
  success: number;
  results: Record<ResultValue, number>;
  distance_m: number | null;
  /** The election its doors were knocked for (the history's separators); null when no door was knocked. */
  election: string | null;
};

/** `next_offset`: "<web tours>,<bot outings>" already shown, to send back as ?offset=. */
export type TourHistoryPage = { tours: TourHistoryItem[]; next_offset: string | null; page?: number; pages?: number };
