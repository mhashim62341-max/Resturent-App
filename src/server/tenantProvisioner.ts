import {
  branches,
  cashRegisters,
  expenseCategories,
  messageTemplates,
  restaurantMemberships,
  restaurantServices,
  roles,
  subscriptionPlans,
  subscriptions,
  whatsappSettings,
} from '../db/schema.ts';
import { eq } from 'drizzle-orm';
import { ALL_SERVICES, DEFAULT_ROLE_TEMPLATES } from './constants.ts';
import type { db as DbType } from '../db/index.ts';

type TxOrDb = typeof DbType;

export async function provisionRestaurantDefaults(
  tx: TxOrDb,
  params: {
    restaurantId: number;
    ownerUserId: number;
    planId?: number;
    billingCycle?: 'monthly' | 'annual';
    trialDays?: number;
    firstBranchName?: string;
    firstBranchAddress?: string;
    firstBranchPhone?: string;
    enabledServices?: string[];
  }
) {
  const {
    restaurantId,
    ownerUserId,
    planId,
    billingCycle = 'monthly',
    trialDays = 14,
    firstBranchName = 'Main Branch',
    firstBranchAddress = '',
    firstBranchPhone = '',
    enabledServices,
  } = params;

  // 1. Default roles
  const createdRoles: Array<typeof roles.$inferSelect> = [];
  for (const tpl of DEFAULT_ROLE_TEMPLATES) {
    const [r] = await tx
      .insert(roles)
      .values({
        restaurantId,
        name: tpl.name,
        description: tpl.description,
        isSystem: true,
        permissionsJson: tpl.permissions,
      })
      .returning();
    createdRoles.push(r);
  }
  const ownerRole = createdRoles.find((r) => r.name === 'Owner') ?? createdRoles[0];

  // 2. First branch
  const [mainBranch] = await tx
    .insert(branches)
    .values({
      restaurantId,
      name: firstBranchName,
      code: 'MAIN',
      address: firstBranchAddress,
      phone: firstBranchPhone,
      managerUserId: ownerUserId,
      status: 'active',
    })
    .returning();

  // 3. Owner membership
  await tx.insert(restaurantMemberships).values({
    restaurantId,
    userId: ownerUserId,
    roleId: ownerRole.id,
    baseRole: 'owner',
    defaultBranchId: mainBranch.id,
    status: 'active',
  });

  // 4. Default cash register for main branch
  await tx.insert(cashRegisters).values({
    restaurantId,
    branchId: mainBranch.id,
    name: 'Main Counter Register',
    isActive: true,
  });

  // 5. Default expense categories
  for (const name of ['Ingredients & Groceries', 'Utilities', 'Rent', 'Staff & Wages', 'Marketing', 'Maintenance']) {
    await tx.insert(expenseCategories).values({ restaurantId, name });
  }

  // 6. Services configuration
  const allowedSet = enabledServices ? new Set(enabledServices) : null;
  for (const svc of ALL_SERVICES) {
    await tx.insert(restaurantServices).values({
      restaurantId,
      serviceKey: svc.key,
      enabled: allowedSet ? allowedSet.has(svc.key) : true,
    });
  }

  // 7. WhatsApp settings (disconnected by default) & default message templates
  await tx.insert(whatsappSettings).values({
    restaurantId,
    providerName: 'Meta Cloud API',
    isConfigured: false,
    connectionStatus: 'disconnected',
  });

  const defaultTemplates = [
    {
      eventKey: 'order_confirmation',
      name: 'Order Confirmation',
      bodyTemplate: 'Hello {{customer_name}}, your order {{order_number}} totaling {{total}} has been received by {{restaurant_name}}.',
    },
    {
      eventKey: 'order_ready',
      name: 'Order Ready',
      bodyTemplate: 'Great news! Order {{order_number}} is now ready at {{branch_name}}.',
    },
    {
      eventKey: 'delivery_update',
      name: 'Delivery Update',
      bodyTemplate: 'Your order {{order_number}} is out for delivery with {{driver_name}}.',
    },
    {
      eventKey: 'reservation_confirmed',
      name: 'Reservation Confirmed',
      bodyTemplate: 'Your table for {{guests}} guests on {{time}} at {{restaurant_name}} is confirmed.',
    },
    {
      eventKey: 'subscription_reminder',
      name: 'Subscription Renewal Reminder',
      bodyTemplate: 'Reminder: Your RestoForge subscription for {{restaurant_name}} renews on {{due_date}}.',
    },
  ];
  for (const tpl of defaultTemplates) {
    await tx.insert(messageTemplates).values({
      restaurantId,
      ...tpl,
      isActive: true,
    });
  }

  // 8. Subscription assignment
  let chosenPlanId = planId;
  if (!chosenPlanId) {
    const plans = await tx.select().from(subscriptionPlans).limit(1);
    chosenPlanId = plans[0]?.id;
  }
  if (chosenPlanId) {
    const planRows = await tx.select().from(subscriptionPlans).where(eq(subscriptionPlans.id, chosenPlanId)).limit(1);
    const plan = planRows[0];
    const effectiveTrialDays = trialDays ?? plan?.trialDays ?? 14;
    const now = new Date();
    const trialEndsAt = new Date(now.getTime() + effectiveTrialDays * 86400_000);
    const periodEnd = new Date(now.getTime() + (billingCycle === 'annual' ? 365 : 30) * 86400_000);
    await tx.insert(subscriptions).values({
      restaurantId,
      planId: chosenPlanId,
      billingCycle,
      status: effectiveTrialDays > 0 ? 'trial' : 'active',
      trialEndsAt: effectiveTrialDays > 0 ? trialEndsAt : null,
      currentPeriodStart: now,
      currentPeriodEnd: periodEnd,
      autoRenew: true,
    });
  }

  return { mainBranch, createdRoles };
}
