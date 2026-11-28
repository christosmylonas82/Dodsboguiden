import type {
  ActivityEntry,
  Contact,
  HousingBenefitNote,
  InventoryItem,
  SurvivingPensionNote,
  Task,
  Transaction,
} from '../lib/types';

/** The single local user of a guest session. Never leaves the browser. */
export const GUEST_USER_ID = 'guest';

export type GuestTask = Omit<Task, 'assignedUser' | 'dueDateStatus'>;

export interface GuestProject {
  id: string;
  slug: string;
  deceasedName: string;
  deceasedDate: string | null;
  status: 'ACTIVE' | 'COMPLETED';
  createdAt: string;
  deletedAt: string | null;
  hasCompany: boolean;
  hasCoOwnership: boolean;
  hasForeignAssets: boolean;
  hasRentalProperty: boolean;
  hasDigitalAssets: boolean;
  tasks: GuestTask[];
  contacts: Contact[];
  inventory: InventoryItem[];
  transactions: Transaction[];
  survivingPensionNotes: SurvivingPensionNote[];
  housingBenefitNotes: HousingBenefitNote[];
  activity: Omit<ActivityEntry, 'user'>[];
}

export interface GuestData {
  version: 1;
  user: {
    name: string;
    hasSeenTipsOnboarding: boolean;
    onboardingVersionSeen: number;
    createdAt: string;
  };
  projects: GuestProject[];
}
