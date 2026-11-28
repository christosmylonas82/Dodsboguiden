// A stand-in for the REST API while the app runs in guest mode. apiFetch()
// routes calls here instead of the network, and each handler answers with the
// same shape the server would, so every page and modal works unchanged on
// data kept in localStorage. Validation mirrors the server's zod schemas so
// that what a guest saves will also pass POST /api/import/guest later.
import { ApiError } from '../lib/api';
import type { ActivityEntry, ProjectDetail, ProjectSummary, Task, User } from '../lib/types';
import {
  getChecklistItems,
  SCENARIO_LABELS,
  type ChecklistScenario,
} from '../../../server/src/lib/checklistTemplate';
import { calculateDueDate, getDueDateStatus, TASK_DAY_OFFSETS } from '../../../server/src/lib/dueDate';
import { CURRENT_ONBOARDING_VERSION } from '../../../server/src/lib/onboarding';
import { readGuestData, writeGuestData } from './guestSession';
import { GUEST_USER_ID, type GuestData, type GuestProject, type GuestTask } from './guestTypes';

export const GUEST_LIMITS = {
  projects: 20,
  itemsPerList: 500,
  shortText: 500,
  longText: 5000,
  taskNotes: 2000,
};

const PHASES = [
  'Direkt efter dödsfall',
  'Begravning & ceremoni',
  'Inför bouppteckning',
  'Under bouppteckning',
  'Avslut & arvskifte',
] as const;
const TASK_STATUSES = ['PENDING', 'IN_PROGRESS', 'DONE', 'SKIPPED'] as const;
const INVENTORY_STATUSES = ['NOT_INVENTORIED', 'INVENTORIED', 'VALUED', 'SOLD'] as const;
const TRANSACTION_TYPES = ['COST', 'INCOME'] as const;
const TRANSACTION_CATEGORIES = ['BEGRAVNING', 'JURIDIK', 'MYNDIGHETER', 'FORSALJNING', 'OVRIGT'] as const;
const PENSION_TYPES = ['BARNPENSION', 'OMSTALLNINGSPENSION'] as const;

const SCENARIO_KEYS: { key: ChecklistScenario; field: ScenarioField }[] = [
  { key: 'company', field: 'hasCompany' },
  { key: 'coOwnership', field: 'hasCoOwnership' },
  { key: 'foreignAssets', field: 'hasForeignAssets' },
  { key: 'rentalProperty', field: 'hasRentalProperty' },
  { key: 'digitalAssets', field: 'hasDigitalAssets' },
];
type ScenarioField = 'hasCompany' | 'hasCoOwnership' | 'hasForeignAssets' | 'hasRentalProperty' | 'hasDigitalAssets';

const ACCOUNT_REQUIRED = 'Skapa ett konto för att använda den här funktionen.';

// ---------- validation (mirrors the server's zod schemas) ----------

type Body = Record<string, unknown>;

function invalid(field: string): never {
  throw new ApiError(400, `Ogiltigt värde: ${field}`);
}

function str(body: Body, field: string, opts: { min?: number; max?: number } = {}): string {
  const v = body[field];
  if (typeof v !== 'string' || v.length < (opts.min ?? 0) || v.length > (opts.max ?? GUEST_LIMITS.shortText)) {
    invalid(field);
  }
  return v;
}

function optStr(body: Body, field: string, max = GUEST_LIMITS.longText): string | null | undefined {
  const v = body[field];
  if (v === undefined || v === null) return v as null | undefined;
  if (typeof v !== 'string' || v.length > max) invalid(field);
  return v;
}

function int(body: Body, field: string, opts: { min?: number; max?: number } = {}): number {
  const v = body[field];
  if (typeof v !== 'number' || !Number.isInteger(v) || v < (opts.min ?? -Infinity) || v > (opts.max ?? Infinity)) {
    invalid(field);
  }
  return v;
}

function optInt(body: Body, field: string, opts: { min?: number; max?: number } = {}): number | undefined {
  return body[field] === undefined ? undefined : int(body, field, opts);
}

function oneOf<T extends string>(body: Body, field: string, values: readonly T[]): T {
  const v = body[field];
  if (typeof v !== 'string' || !values.includes(v as T)) invalid(field);
  return v as T;
}

function optOneOf<T extends string>(body: Body, field: string, values: readonly T[]): T | undefined {
  return body[field] === undefined ? undefined : oneOf(body, field, values);
}

function optBool(body: Body, field: string): boolean | undefined {
  const v = body[field];
  if (v === undefined) return undefined;
  if (typeof v !== 'boolean') invalid(field);
  return v;
}

function optDate(body: Body, field: string): string | null | undefined {
  const v = body[field];
  if (v === undefined || v === null) return v as null | undefined;
  if (typeof v !== 'string' || Number.isNaN(Date.parse(v))) invalid(field);
  return new Date(v).toISOString();
}

// ---------- helpers ----------

function now(): string {
  return new Date().toISOString();
}

function newId(): string {
  return crypto.randomUUID();
}

function slugify(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[åä]/g, 'a')
    .replace(/ö/g, 'o')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
  const suffix = Array.from(crypto.getRandomValues(new Uint8Array(3)), (b) => b.toString(16).padStart(2, '0')).join('');
  return `${base || 'dodsbo'}-${suffix}`;
}

function guestUserSummary(data: GuestData) {
  return { id: GUEST_USER_ID, name: data.user.name, email: '', profileImageUrl: null, profilePicture: null };
}

export function toGuestUser(data: GuestData): User {
  return {
    id: GUEST_USER_ID,
    email: '',
    emailIsPlaceholder: true,
    emailEditable: false,
    name: data.user.name,
    role: 'USER',
    hasSeenTipsOnboarding: data.user.hasSeenTipsOnboarding,
    onboardingVersionSeen: data.user.onboardingVersionSeen,
    currentOnboardingVersion: CURRENT_ONBOARDING_VERSION,
    profileImageUrl: null,
    profilePicture: null,
    hasPassword: false,
    createdAt: data.user.createdAt,
    isGuest: true,
  };
}

function findProject(data: GuestData, idOrSlug: string): GuestProject {
  const project = data.projects.find((p) => p.id === idOrSlug || p.slug === idOrSlug);
  if (!project) throw new ApiError(404, 'Project not found');
  return project;
}

function findIn<T extends { id: string }>(list: T[], id: string, label: string): T {
  const item = list.find((x) => x.id === id);
  if (!item) throw new ApiError(404, `${label} not found`);
  return item;
}

function ensureRoom(list: unknown[]) {
  if (list.length >= GUEST_LIMITS.itemsPerList) {
    throw new ApiError(400, 'Gränsen för gästläget är nådd. Skapa ett konto för att lägga till fler.');
  }
}

function logActivity(project: GuestProject, action: string, taskId: string | null = null) {
  project.activity.push({ id: newId(), action, timestamp: now(), taskId });
}

function toTask(data: GuestData, task: GuestTask): Task {
  return {
    ...task,
    assignedUser: task.assignedTo === GUEST_USER_ID ? guestUserSummary(data) : null,
    dueDateStatus: getDueDateStatus(task.dueDate ? new Date(task.dueDate) : null),
  };
}

function projectBase(p: GuestProject) {
  return {
    id: p.id,
    slug: p.slug,
    deceasedName: p.deceasedName,
    deceasedDate: p.deceasedDate,
    status: p.status,
    createdAt: p.createdAt,
    deletedAt: p.deletedAt,
    hasCompany: p.hasCompany,
    hasCoOwnership: p.hasCoOwnership,
    hasForeignAssets: p.hasForeignAssets,
    hasRentalProperty: p.hasRentalProperty,
    hasDigitalAssets: p.hasDigitalAssets,
  };
}

function toDetail(data: GuestData, p: GuestProject): ProjectDetail {
  return {
    ...projectBase(p),
    tasks: [...p.tasks].sort((a, b) => a.orderIndex - b.orderIndex).map((t) => toTask(data, t)),
    members: [
      {
        id: `${p.id}-member`,
        projectId: p.id,
        userId: GUEST_USER_ID,
        email: '',
        role: 'ADMIN',
        user: guestUserSummary(data),
      },
    ],
    invitations: [],
  };
}

function toSummary(p: GuestProject): ProjectSummary {
  const counted = p.tasks.filter((t) => t.status !== 'SKIPPED');
  return {
    id: p.id,
    slug: p.slug,
    deceasedName: p.deceasedName,
    status: p.status,
    createdAt: p.createdAt,
    deletedAt: p.deletedAt,
    memberCount: 1,
    progress: counted.length ? Math.round((counted.filter((t) => t.completed).length / counted.length) * 100) : 0,
    hasStarted: counted.some((t) => t.completed || t.status === 'IN_PROGRESS'),
  };
}

function templateTasks(
  projectId: string,
  scenarios: ChecklistScenario[],
  deceasedDate: string | null,
  startIndex: number,
  only?: (scenario: ChecklistScenario | undefined) => boolean,
): GuestTask[] {
  return getChecklistItems(scenarios)
    .filter((item) => (only ? only(item.scenario) : true))
    .map((item, index) => ({
      id: newId(),
      projectId,
      title: item.title,
      description: item.description,
      moreInfo: item.moreInfo,
      url: item.url,
      phase: item.phase,
      completed: false,
      completedBy: null,
      completedAt: null,
      status: 'PENDING',
      priority: item.priority,
      timeEstimate: item.timeEstimate,
      responsibleRole: item.responsibleRole,
      assignedTo: null,
      orderIndex: startIndex + index,
      notes: null,
      dueDate:
        deceasedDate && TASK_DAY_OFFSETS[item.title] !== undefined
          ? calculateDueDate(new Date(deceasedDate), TASK_DAY_OFFSETS[item.title]).toISOString()
          : null,
      isCustom: false,
    }));
}

// ---------- handlers ----------

interface Ctx {
  method: string;
  parts: string[];
  query: URLSearchParams;
  body: Body;
  data: GuestData;
}

/** Returns the response value, and whether `data` was modified and must be saved. */
type Result = { value: unknown; dirty: boolean };
const read = (value: unknown): Result => ({ value, dirty: false });
const wrote = (value: unknown): Result => ({ value, dirty: true });

function handleAuth({ method, parts, body, data }: Ctx): Result {
  const sub = parts.slice(1).join('/');
  if (sub === 'me' && method === 'GET') return read(toGuestUser(data));
  if (sub === 'me' && method === 'PUT') {
    data.user.name = str(body, 'name', { min: 1, max: 100 });
    return wrote(toGuestUser(data));
  }
  if (sub === 'me/seen-tips' && method === 'PUT') {
    data.user.hasSeenTipsOnboarding = true;
    return wrote(toGuestUser(data));
  }
  if (sub === 'me/seen-onboarding' && method === 'PUT') {
    data.user.onboardingVersionSeen = CURRENT_ONBOARDING_VERSION;
    return wrote(toGuestUser(data));
  }
  throw new ApiError(403, ACCOUNT_REQUIRED);
}

function handleProjects(ctx: Ctx): Result {
  const { method, parts, query, body, data } = ctx;

  if (parts.length === 1) {
    if (method === 'GET') {
      const includeArchived = query.get('includeArchived') === 'true';
      const list = data.projects.filter((p) => includeArchived || !p.deletedAt);
      return read([...list].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(toSummary));
    }
    if (method === 'POST') return createProject(data, body);
  }

  const project = findProject(data, parts[1]);
  const resource = parts[2];
  const itemId = parts[3];

  if (!resource) {
    if (method === 'GET') {
      if (project.deletedAt) throw new ApiError(404, 'Project not found');
      return read(toDetail(data, project));
    }
    if (method === 'PATCH') return updateProject(project, body);
  }

  switch (resource) {
    case 'scenarios':
      if (method === 'PATCH') return updateScenarios(data, project, body);
      break;
    case 'archive':
      if (method === 'PATCH') {
        project.deletedAt = now();
        return wrote(projectBase(project));
      }
      break;
    case 'restore':
      if (method === 'PATCH') {
        project.deletedAt = null;
        return wrote(projectBase(project));
      }
      break;
    case 'permanent':
      if (method === 'DELETE') return deleteProject(data, project, body);
      break;
    case 'invite':
    case 'members':
      throw new ApiError(403, 'Skapa ett konto för att bjuda in andra till dödsboet.');
    case 'tasks':
      return handleTasks(ctx, project, itemId);
    case 'activity':
      if (method === 'GET') return read(listActivity(data, project, query));
      break;
    case 'documents':
      if (method === 'GET') return read([]);
      throw new ApiError(403, 'Skapa ett konto för att ladda upp dokument.');
    case 'contacts':
      return handleContacts(ctx, project, itemId);
    case 'inventory':
      return handleInventory(ctx, project, itemId);
    case 'transactions':
      return handleTransactions(ctx, project, itemId);
    case 'surviving-pension':
      return handleSurvivingPension(ctx, project, itemId);
    case 'housing-benefit':
      return handleHousingBenefit(ctx, project, itemId);
  }
  throw new ApiError(404, 'Not found');
}

function createProject(data: GuestData, body: Body): Result {
  if (data.projects.length >= GUEST_LIMITS.projects) {
    throw new ApiError(400, 'Gränsen för gästläget är nådd. Skapa ett konto för att lägga till fler dödsbon.');
  }
  const deceasedName = str(body, 'deceasedName', { min: 1, max: 100 });
  const deceasedDate = optDate(body, 'deceasedDate') ?? null;
  const id = newId();
  const flags = Object.fromEntries(SCENARIO_KEYS.map(({ field }) => [field, optBool(body, field) ?? false])) as Record<
    ScenarioField,
    boolean
  >;
  const scenarios = SCENARIO_KEYS.filter(({ field }) => flags[field]).map(({ key }) => key);

  const project: GuestProject = {
    id,
    slug: slugify(deceasedName),
    deceasedName,
    deceasedDate,
    status: 'ACTIVE',
    createdAt: now(),
    deletedAt: null,
    ...flags,
    tasks: templateTasks(id, scenarios, deceasedDate, 0),
    contacts: [],
    inventory: [],
    transactions: [],
    survivingPensionNotes: [],
    housingBenefitNotes: [],
    activity: [],
  };
  logActivity(project, 'project_created');
  data.projects.push(project);
  return wrote(toDetail(data, project));
}

function updateProject(project: GuestProject, body: Body): Result {
  const deceasedName = str(body, 'deceasedName', { min: 1, max: 100 });
  const deceasedDate = optDate(body, 'deceasedDate');
  if (deceasedName !== project.deceasedName) {
    project.deceasedName = deceasedName;
    logActivity(project, `renamed the dödsbo to "${deceasedName}"`);
  }
  if (deceasedDate !== undefined && deceasedDate !== project.deceasedDate) {
    project.deceasedDate = deceasedDate;
    logActivity(
      project,
      `changed the dödsfallsdatum to "${deceasedDate ? deceasedDate.split('T')[0] : 'inget datum'}"`,
    );
  }
  return wrote(projectBase(project));
}

function updateScenarios(data: GuestData, project: GuestProject, body: Body): Result {
  const requested = Object.fromEntries(SCENARIO_KEYS.map(({ field }) => [field, optBool(body, field)])) as Record<
    ScenarioField,
    boolean | undefined
  >;
  const enabled = SCENARIO_KEYS.filter(({ field }) => requested[field] === true && !project[field]).map((s) => s.key);
  const disabled = SCENARIO_KEYS.filter(({ field }) => requested[field] === false && project[field]).map((s) => s.key);

  const disabledTitles = new Set(
    getChecklistItems(disabled)
      .filter((item) => item.scenario && disabled.includes(item.scenario))
      .map((item) => item.title),
  );
  project.tasks = project.tasks.filter((t) => t.isCustom || !disabledTitles.has(t.title));

  const existingTitles = new Set(project.tasks.map((t) => t.title));
  const nextIndex = project.tasks.length ? Math.max(...project.tasks.map((t) => t.orderIndex)) + 1 : 0;
  const added = templateTasks(
    project.id,
    enabled,
    project.deceasedDate,
    nextIndex,
    (scenario) => Boolean(scenario && enabled.includes(scenario)),
  ).filter((t) => !existingTitles.has(t.title));
  project.tasks.push(...added.map((t, i) => ({ ...t, orderIndex: nextIndex + i })));

  for (const { field } of SCENARIO_KEYS) {
    if (requested[field] !== undefined) project[field] = requested[field]!;
  }
  if (enabled.length) {
    logActivity(project, `aktiverade checklista för: ${enabled.map((s) => SCENARIO_LABELS[s]).join(', ')}`);
  }
  if (disabled.length) {
    logActivity(project, `tog bort checklista för: ${disabled.map((s) => SCENARIO_LABELS[s]).join(', ')}`);
  }
  return wrote({ ...projectBase(project), tasks: toDetail(data, project).tasks });
}

function deleteProject(data: GuestData, project: GuestProject, body: Body): Result {
  const confirmation = str(body, 'confirmationText', { min: 1 });
  if (!project.deletedAt) throw new ApiError(400, 'Project must be archived before it can be permanently deleted');
  if (confirmation !== project.deceasedName) throw new ApiError(400, 'Confirmation text does not match the project name');
  data.projects = data.projects.filter((p) => p.id !== project.id);
  return wrote(undefined);
}

function handleTasks({ method, body, data }: Ctx, project: GuestProject, taskId?: string): Result {
  if (!taskId && method === 'POST') {
    ensureRoom(project.tasks);
    const task: GuestTask = {
      id: newId(),
      projectId: project.id,
      title: str(body, 'title', { min: 1 }),
      description: null,
      moreInfo: null,
      url: null,
      phase: oneOf(body, 'phase', PHASES),
      completed: false,
      completedBy: null,
      completedAt: null,
      status: 'PENDING',
      priority: null,
      timeEstimate: null,
      responsibleRole: null,
      assignedTo: null,
      orderIndex: project.tasks.reduce((max, t) => Math.max(max, t.orderIndex), -1) + 1,
      notes: null,
      dueDate: null,
      isCustom: true,
    };
    project.tasks.push(task);
    logActivity(project, `added task "${task.title}"`, task.id);
    return wrote(toTask(data, task));
  }
  if (!taskId) throw new ApiError(404, 'Not found');

  const task = findIn(project.tasks, taskId, 'Task');
  if (method === 'DELETE') {
    if (!task.isCustom) throw new ApiError(400, 'Only custom tasks can be deleted');
    project.tasks = project.tasks.filter((t) => t.id !== task.id);
    logActivity(project, `removed task "${task.title}"`);
    return wrote(undefined);
  }
  if (method !== 'PUT') throw new ApiError(404, 'Not found');

  const title = body.title === undefined ? undefined : str(body, 'title', { min: 1 });
  const completed = optBool(body, 'completed');
  const status = optOneOf(body, 'status', TASK_STATUSES);
  const notes = optStr(body, 'notes', GUEST_LIMITS.taskNotes);
  const dueDate = optDate(body, 'dueDate');
  const assignedTo = body.assignedTo;
  if (assignedTo !== undefined && assignedTo !== null && assignedTo !== GUEST_USER_ID) {
    throw new ApiError(400, 'Assignee must be a member of this project');
  }

  const nextStatus = status ?? (completed !== undefined ? (completed ? 'DONE' : 'PENDING') : undefined);
  const statusChanged = nextStatus !== undefined && nextStatus !== task.status;
  const assignedChanged = assignedTo !== undefined && assignedTo !== task.assignedTo;

  if (title !== undefined) task.title = title;
  if (nextStatus !== undefined) {
    task.status = nextStatus;
    task.completed = nextStatus === 'DONE';
    task.completedBy = nextStatus === 'DONE' ? GUEST_USER_ID : null;
    task.completedAt = nextStatus === 'DONE' ? now() : null;
  }
  if (assignedTo !== undefined) task.assignedTo = assignedTo as string | null;
  if (notes !== undefined) task.notes = notes;
  if (dueDate !== undefined) task.dueDate = dueDate;

  if (statusChanged) logActivity(project, `changed status of "${task.title}" to ${nextStatus}`, task.id);
  if (assignedChanged) {
    logActivity(
      project,
      task.assignedTo ? `assigned "${task.title}" to ${data.user.name}` : `unassigned "${task.title}"`,
      task.id,
    );
  }
  return wrote(toTask(data, task));
}

function listActivity(data: GuestData, project: GuestProject, query: URLSearchParams): ActivityEntry[] {
  const limit = Number(query.get('limit'));
  const sorted = [...project.activity].sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  const user = guestUserSummary(data);
  return (Number.isInteger(limit) && limit > 0 ? sorted.slice(0, limit) : sorted).map((entry) => ({
    ...entry,
    user: { id: user.id, name: user.name, profileImageUrl: null, profilePicture: null },
  }));
}

function handleContacts({ method, body }: Ctx, project: GuestProject, id?: string): Result {
  if (!id && method === 'GET') return read([...project.contacts].sort((a, b) => a.createdAt.localeCompare(b.createdAt)));
  if (!id && method === 'POST') {
    ensureRoom(project.contacts);
    const contact = {
      id: newId(),
      projectId: project.id,
      name: str(body, 'name', { min: 1 }),
      relation: str(body, 'relation', { min: 1 }),
      phone: optStr(body, 'phone', GUEST_LIMITS.shortText) ?? null,
      email: optStr(body, 'email', GUEST_LIMITS.shortText) ?? null,
      notes: optStr(body, 'notes') ?? null,
      createdAt: now(),
    };
    if (contact.email !== null && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact.email)) invalid('email');
    project.contacts.push(contact);
    logActivity(project, `added contact "${contact.name}"`);
    return wrote(contact);
  }
  if (!id) throw new ApiError(404, 'Not found');
  const contact = findIn(project.contacts, id, 'Contact');
  if (method === 'DELETE') {
    project.contacts = project.contacts.filter((c) => c.id !== id);
    return wrote(undefined);
  }
  if (method === 'PATCH') {
    if (body.name !== undefined) contact.name = str(body, 'name', { min: 1 });
    if (body.relation !== undefined) contact.relation = str(body, 'relation', { min: 1 });
    for (const field of ['phone', 'email', 'notes'] as const) {
      const v = optStr(body, field, field === 'notes' ? GUEST_LIMITS.longText : GUEST_LIMITS.shortText);
      if (v !== undefined) contact[field] = v;
    }
    if (contact.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact.email)) invalid('email');
    return wrote(contact);
  }
  throw new ApiError(404, 'Not found');
}

function handleInventory({ method, body }: Ctx, project: GuestProject, id?: string): Result {
  if (!id && method === 'GET') return read([...project.inventory].sort((a, b) => a.createdAt.localeCompare(b.createdAt)));
  if (!id && method === 'POST') {
    ensureRoom(project.inventory);
    const item = {
      id: newId(),
      projectId: project.id,
      type: str(body, 'type'),
      value: int(body, 'value', { min: -2_000_000_000, max: 2_000_000_000 }),
      comments: optStr(body, 'comments') ?? null,
      status: optOneOf(body, 'status', INVENTORY_STATUSES) ?? 'NOT_INVENTORIED',
      createdAt: now(),
    };
    project.inventory.push(item);
    logActivity(project, `added inventory item "${item.type || 'Utan namn'}"`);
    return wrote(item);
  }
  if (!id) throw new ApiError(404, 'Not found');
  const item = findIn(project.inventory, id, 'Inventory item');
  if (method === 'DELETE') {
    project.inventory = project.inventory.filter((i) => i.id !== id);
    return wrote(undefined);
  }
  if (method === 'PATCH') {
    if (body.type !== undefined) item.type = str(body, 'type');
    const value = optInt(body, 'value', { min: -2_000_000_000, max: 2_000_000_000 });
    if (value !== undefined) item.value = value;
    const comments = optStr(body, 'comments');
    if (comments !== undefined) item.comments = comments;
    item.status = optOneOf(body, 'status', INVENTORY_STATUSES) ?? item.status;
    return wrote(item);
  }
  throw new ApiError(404, 'Not found');
}

function handleTransactions({ method, body }: Ctx, project: GuestProject, id?: string): Result {
  if (!id && method === 'GET') return read([...project.transactions].sort((a, b) => b.date.localeCompare(a.date)));
  if (!id && method === 'POST') {
    ensureRoom(project.transactions);
    const transaction = {
      id: newId(),
      projectId: project.id,
      type: oneOf(body, 'type', TRANSACTION_TYPES),
      category: oneOf(body, 'category', TRANSACTION_CATEGORIES),
      description: str(body, 'description', { min: 1 }),
      amount: int(body, 'amount', { min: 1, max: 2_000_000_000 }),
      date: optDate(body, 'date') ?? now(),
      notes: optStr(body, 'notes') ?? null,
      createdAt: now(),
    };
    project.transactions.push(transaction);
    logActivity(project, `added transaction "${transaction.description}"`);
    return wrote(transaction);
  }
  if (!id) throw new ApiError(404, 'Not found');
  const transaction = findIn(project.transactions, id, 'Transaction');
  if (method === 'DELETE') {
    project.transactions = project.transactions.filter((t) => t.id !== id);
    return wrote(undefined);
  }
  if (method === 'PATCH') {
    transaction.type = optOneOf(body, 'type', TRANSACTION_TYPES) ?? transaction.type;
    transaction.category = optOneOf(body, 'category', TRANSACTION_CATEGORIES) ?? transaction.category;
    if (body.description !== undefined) transaction.description = str(body, 'description', { min: 1 });
    transaction.amount = optInt(body, 'amount', { min: 1, max: 2_000_000_000 }) ?? transaction.amount;
    const date = optDate(body, 'date');
    if (date) transaction.date = date;
    const notes = optStr(body, 'notes');
    if (notes !== undefined) transaction.notes = notes;
    return wrote(transaction);
  }
  throw new ApiError(404, 'Not found');
}

function handleSurvivingPension({ method, body }: Ctx, project: GuestProject, id?: string): Result {
  if (!id && method === 'GET') {
    return read([...project.survivingPensionNotes].sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
  }
  if (!id && method === 'POST') {
    ensureRoom(project.survivingPensionNotes);
    const pensionType = oneOf(body, 'pensionType', PENSION_TYPES);
    const childAge = optInt(body, 'childAge', { min: 0, max: 25 });
    const survivorAge = optInt(body, 'survivorAge', { min: 18, max: 67 });
    if (pensionType === 'BARNPENSION' ? childAge === undefined : survivorAge === undefined) {
      throw new ApiError(400, 'childAge is required for BARNPENSION, survivorAge is required for OMSTALLNINGSPENSION');
    }
    const note = {
      id: newId(),
      projectId: project.id,
      pensionType,
      childAge: childAge ?? null,
      studyingGymnasium: optBool(body, 'studyingGymnasium') ?? null,
      survivorAge: survivorAge ?? null,
      hasChildren: optBool(body, 'hasChildren') ?? null,
      notes: optStr(body, 'notes') ?? null,
      createdAt: now(),
    };
    project.survivingPensionNotes.push(note);
    return wrote(note);
  }
  if (id && method === 'DELETE') {
    findIn(project.survivingPensionNotes, id, 'Note');
    project.survivingPensionNotes = project.survivingPensionNotes.filter((n) => n.id !== id);
    return wrote(undefined);
  }
  throw new ApiError(404, 'Not found');
}

function handleHousingBenefit({ method, body }: Ctx, project: GuestProject, id?: string): Result {
  if (!id && method === 'GET') {
    return read([...project.housingBenefitNotes].sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
  }
  if (!id && method === 'POST') {
    ensureRoom(project.housingBenefitNotes);
    const age = int(body, 'age', { min: 0, max: 120 });
    const note = {
      id: newId(),
      projectId: project.id,
      age,
      incomeBeforeTax: int(body, 'incomeBeforeTax', { min: 0, max: 2_000_000_000 }),
      assets: int(body, 'assets', { min: 0, max: 2_000_000_000 }),
      housingCost: int(body, 'housingCost', { min: 0, max: 2_000_000_000 }),
      meetsAgeRequirement: age >= 67,
      notes: optStr(body, 'notes') ?? null,
      createdAt: now(),
    };
    project.housingBenefitNotes.push(note);
    return wrote(note);
  }
  if (id && method === 'DELETE') {
    findIn(project.housingBenefitNotes, id, 'Note');
    project.housingBenefitNotes = project.housingBenefitNotes.filter((n) => n.id !== id);
    return wrote(undefined);
  }
  throw new ApiError(404, 'Not found');
}

function route(ctx: Ctx): Result {
  switch (ctx.parts[0]) {
    case 'auth':
      return handleAuth(ctx);
    case 'projects':
      return handleProjects(ctx);
    case 'notifications':
      if (ctx.method === 'GET') return read({ notifications: [], unreadCount: 0 });
      throw new ApiError(404, 'Notification not found');
    case 'invitations':
      if (ctx.method === 'GET') return read([]);
      throw new ApiError(404, 'Invitation not found');
    case 'reports':
      throw new ApiError(403, 'Skapa ett konto för att rapportera ett problem, eller använd kontaktformuläret.');
  }
  throw new ApiError(404, 'Inte tillgängligt i gästläge.');
}

/** Answers one apiFetch() call from guest storage. */
export async function handleGuestRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const data = readGuestData();
  if (!data) throw new ApiError(401, 'Gästsessionen hittades inte. Starta gästläget igen.');

  const [pathname, search = ''] = path.split('?');
  let body: Body = {};
  if (typeof options.body === 'string' && options.body) {
    try {
      body = JSON.parse(options.body) as Body;
    } catch {
      throw new ApiError(400, 'Validation failed');
    }
  }

  const ctx: Ctx = {
    method: (options.method ?? 'GET').toUpperCase(),
    parts: pathname.split('/').filter(Boolean).map(decodeURIComponent),
    query: new URLSearchParams(search),
    body,
    data,
  };

  const { value, dirty } = route(ctx);
  if (dirty && !writeGuestData(ctx.data)) {
    throw new ApiError(
      507,
      'Webbläsaren kunde inte spara ändringen (lagringen kan vara full eller blockerad). Skapa ett konto för att spara säkert.',
    );
  }
  // Hand back a copy so callers can't mutate stored state by accident.
  return (value === undefined ? undefined : structuredClone(value)) as T;
}
