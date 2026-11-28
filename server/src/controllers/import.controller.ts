import { randomUUID } from 'node:crypto';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { HttpError } from '../middleware/errorHandler.js';
import { generateProjectSlug } from '../lib/slug.js';

// The guest's local user id (client/src/guest/guestTypes.ts). Anything the
// guest did "as themselves" is re-attributed to the signed-in account.
const GUEST_USER_ID = 'guest';

// Limits mirror client/src/guest/localApi.ts (GUEST_LIMITS), so anything the
// guest could save locally is accepted here, and nothing larger.
const MAX_PROJECTS = 20;
const MAX_ITEMS = 500;
const SHORT = 500;
const LONG = 5000;

const isoDate = z.string().datetime();
const shortText = z.string().max(SHORT);
const longText = z.string().max(LONG);
const int = z.number().int().min(-2_000_000_000).max(2_000_000_000);
const amount = z.number().int().min(0).max(2_000_000_000);

const taskSchema = z.object({
  id: z.string().max(100),
  title: z.string().min(1).max(SHORT),
  description: longText.nullable(),
  moreInfo: longText.nullable(),
  url: z.string().max(2000).nullable(),
  phase: z.enum(['Direkt efter dödsfall', 'Begravning & ceremoni', 'Inför bouppteckning', 'Under bouppteckning', 'Avslut & arvskifte']),
  completed: z.boolean(),
  completedBy: z.string().max(100).nullable(),
  completedAt: isoDate.nullable(),
  status: z.enum(['PENDING', 'IN_PROGRESS', 'DONE', 'SKIPPED']),
  priority: z.enum(['NOW', 'SOON', 'LATER']).nullable(),
  timeEstimate: shortText.nullable(),
  responsibleRole: shortText.nullable(),
  assignedTo: z.string().max(100).nullable(),
  orderIndex: z.number().int().min(0).max(100_000),
  notes: z.string().max(2000).nullable(),
  dueDate: isoDate.nullable(),
  isCustom: z.boolean(),
});

const projectSchema = z.object({
  deceasedName: z.string().min(1).max(100),
  deceasedDate: isoDate.nullable(),
  status: z.enum(['ACTIVE', 'COMPLETED']),
  createdAt: isoDate,
  deletedAt: isoDate.nullable(),
  hasCompany: z.boolean(),
  hasCoOwnership: z.boolean(),
  hasForeignAssets: z.boolean(),
  hasRentalProperty: z.boolean(),
  hasDigitalAssets: z.boolean(),
  tasks: z.array(taskSchema).max(MAX_ITEMS),
  contacts: z
    .array(
      z.object({
        name: z.string().min(1).max(SHORT),
        relation: z.string().min(1).max(SHORT),
        phone: shortText.nullable(),
        // Same check the guest adapter applied when it was saved; a stricter
        // one here would make that guest's data impossible to import.
        email: z.string().regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/).max(SHORT).nullable(),
        notes: longText.nullable(),
        createdAt: isoDate,
      }),
    )
    .max(MAX_ITEMS),
  inventory: z
    .array(
      z.object({
        type: shortText,
        value: int,
        comments: longText.nullable(),
        status: z.enum(['NOT_INVENTORIED', 'INVENTORIED', 'VALUED', 'SOLD']),
        createdAt: isoDate,
      }),
    )
    .max(MAX_ITEMS),
  transactions: z
    .array(
      z.object({
        type: z.enum(['COST', 'INCOME']),
        category: z.enum(['BEGRAVNING', 'JURIDIK', 'MYNDIGHETER', 'FORSALJNING', 'OVRIGT']),
        description: z.string().min(1).max(SHORT),
        amount: amount.min(1),
        date: isoDate,
        notes: longText.nullable(),
        createdAt: isoDate,
      }),
    )
    .max(MAX_ITEMS),
  survivingPensionNotes: z
    .array(
      z.object({
        pensionType: z.enum(['BARNPENSION', 'OMSTALLNINGSPENSION']),
        childAge: z.number().int().min(0).max(25).nullable(),
        studyingGymnasium: z.boolean().nullable(),
        survivorAge: z.number().int().min(18).max(67).nullable(),
        hasChildren: z.boolean().nullable(),
        notes: longText.nullable(),
        createdAt: isoDate,
      }),
    )
    .max(MAX_ITEMS),
  housingBenefitNotes: z
    .array(
      z.object({
        age: z.number().int().min(0).max(120),
        incomeBeforeTax: amount,
        assets: amount,
        housingCost: amount,
        notes: longText.nullable(),
        createdAt: isoDate,
      }),
    )
    .max(MAX_ITEMS),
  activity: z
    .array(
      z.object({
        action: z.string().min(1).max(LONG),
        timestamp: isoDate,
        taskId: z.string().max(100).nullable(),
      }),
    )
    .max(MAX_ITEMS * 4),
});

const importSchema = z.object({
  projects: z.array(projectSchema).min(1).max(MAX_PROJECTS),
});

type ImportedProject = z.infer<typeof projectSchema>;

const asUser = (localId: string | null, userId: string) => (localId === GUEST_USER_ID ? userId : null);
const toDate = (value: string | null) => (value ? new Date(value) : null);

function projectCreateData(project: ImportedProject, userId: string, email: string) {
  // Fresh server ids; keep a map so activity rows still point at their task.
  const taskIds = new Map(project.tasks.map((task) => [task.id, randomUUID()]));

  return {
    slug: generateProjectSlug(project.deceasedName),
    ownerId: userId,
    deceasedName: project.deceasedName,
    deceasedDate: toDate(project.deceasedDate),
    status: project.status,
    createdAt: new Date(project.createdAt),
    deletedAt: toDate(project.deletedAt),
    hasCompany: project.hasCompany,
    hasCoOwnership: project.hasCoOwnership,
    hasForeignAssets: project.hasForeignAssets,
    hasRentalProperty: project.hasRentalProperty,
    hasDigitalAssets: project.hasDigitalAssets,
    members: { create: { userId, email, role: 'ADMIN' as const } },
    tasks: {
      create: project.tasks.map(({ id, completedBy, completedAt, assignedTo, dueDate, ...task }) => ({
        ...task,
        id: taskIds.get(id),
        completedBy: asUser(completedBy, userId),
        completedAt: toDate(completedAt),
        assignedTo: asUser(assignedTo, userId),
        dueDate: toDate(dueDate),
      })),
    },
    contacts: { create: project.contacts.map((c) => ({ ...c, createdAt: new Date(c.createdAt) })) },
    inventoryItems: { create: project.inventory.map((i) => ({ ...i, createdAt: new Date(i.createdAt) })) },
    transactions: {
      create: project.transactions.map((t) => ({ ...t, date: new Date(t.date), createdAt: new Date(t.createdAt) })),
    },
    survivingPensionNotes: {
      create: project.survivingPensionNotes.map((n) => ({ ...n, createdAt: new Date(n.createdAt) })),
    },
    housingBenefitNotes: {
      create: project.housingBenefitNotes.map((n) => ({
        ...n,
        meetsAgeRequirement: n.age >= 67,
        createdAt: new Date(n.createdAt),
      })),
    },
    activity: {
      create: [
        ...project.activity.map((a) => ({
          userId,
          action: a.action,
          timestamp: new Date(a.timestamp),
          taskId: a.taskId ? (taskIds.get(a.taskId) ?? null) : null,
        })),
        { userId, action: 'imported the dödsbo from guest mode', timestamp: new Date() },
      ],
    },
  };
}

/**
 * Moves a guest's locally stored projects into the signed-in account. All or
 * nothing: one transaction, so a failure leaves no partial projects behind and
 * the client keeps its local copy. The client only calls this for an account
 * created after the guest chose to convert (see migrateGuestData.ts).
 */
export async function importGuestData(req: Request, res: Response) {
  const body = importSchema.parse(req.body);
  const userId = req.user!.userId;

  const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } });
  if (!user) {
    throw new HttpError(404, 'User not found');
  }

  const created = await prisma.$transaction(
    (tx) =>
      Promise.all(
        body.projects.map((project) =>
          tx.project.create({ data: projectCreateData(project, userId, user.email), select: { id: true, slug: true } }),
        ),
      ),
    { timeout: 30_000 },
  );

  res.status(201).json({ projects: created });
}
