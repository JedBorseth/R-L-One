import { CONFIRM, type McpTool, PAGE, readTool, type ToolCaller, writeTool } from "../tool.ts";

/** Tasks are kept against lower-case emails and matched exactly, as `actorEmail` writes them. */
const mine = ({ email }: ToolCaller) => ({ assignedTo: email.trim().toLowerCase() });

/** How both task lists work: one RPC, so one wording. */
const TASK_LIST =
  "Each has its id, customer, item (specNo) or quote it is about, type code, assignee, due " +
  "date (dueOn), notes, rating (chance of winning, %) and, once completed, when and the " +
  "outcome. status is open (the default), completed or all. Sorted by due date, oldest first, " +
  "so overdue comes first: for overdue pass yesterday's date as dueOnOrBefore, for due today " +
  "pass today's and keep the rows with that dueOn. There is no filter on when a task was " +
  "completed, and completed tasks also come oldest due date first";

/** Customer accounts, their contacts, contact log and CRM tasks. */
export const CUSTOMER_TOOLS: ReadonlyArray<McpTool> = [
  readTool("listCustomers", {
    title: "Find customers",
    description:
      "Search customer and prospect accounts by code, name or postcode (contains, any case). " +
      "Returns each account's code, name, type, rep, credit status and status, newest first. " +
      "Use it to turn a customer's name into the account code the other tools take.",
    defaults: { limit: PAGE },
  }),
  readTool("getCustomer", {
    title: "Get a customer",
    description:
      "One customer account by its code: address, phone and email, rep, credit limit and " +
      "status, payment and delivery terms, notes, and when it was last contacted, quoted and " +
      "ordered. Its people, delivery addresses, contact log and tasks have their own tools: " +
      "listContacts, listDeliveryAddresses, listCustomerActivities, listCrmTasks.",
  }),
  readTool("listContacts", {
    title: "List a customer's contacts",
    description:
      "The people at one customer (customerCode), by last name: id, name, job title, phone, " +
      "mobile, email, notes and whether they are left out of mailshots. Use it for who to call, " +
      "and for the contact ids that logCustomerActivity and updateContact take.",
    defaults: { limit: PAGE },
  }),
  readTool("listDeliveryAddresses", {
    title: "List a customer's delivery addresses",
    description:
      "One customer's delivery addresses by number: name, address, phone, contact name and " +
      "email, delivery restrictions, delivery and zone codes, and which is the default. Addresses no longer " +
      "used are left out unless includeInactive is true. The account's own address is in " +
      "getCustomer.",
    defaults: { limit: PAGE },
  }),
  readTool("listCustomerActivities", {
    title: "Read a customer's contact log",
    description:
      "One customer's contact log, latest first: each call, visit, email or meeting staff " +
      "logged, with its date, who they spoke to, outcome code, notes and who logged it. Use it " +
      'for "when did we last talk to them" and "what was said". What is still to be done is in ' +
      "listCrmTasks.",
    defaults: { limit: PAGE },
  }),
  readTool("listCrmTasks", {
    name: "listMyCrmTasks",
    title: "List my CRM tasks",
    description:
      "CRM tasks (follow-ups: calls to return, samples to chase, quotes to follow up) assigned " +
      `to the signed-in person. ${TASK_LIST}. For "what's on my plate today" or what they ` +
      "finished this week use operationsBrief, which gives their overdue, due today and " +
      "recently completed tasks in one call.",
    defaults: { limit: PAGE },
    fixed: mine,
  }),
  readTool("listCrmTasks", {
    title: "List CRM tasks",
    description:
      "CRM tasks (follow-ups) for everyone, or for one customer (customerCode), item (specNo) " +
      "or member of staff (assignedTo: their email, lower case, from listStaffDirectory). " +
      `${TASK_LIST}. For the signed-in person's own tasks use listMyCrmTasks.`,
    defaults: { limit: PAGE },
  }),
  readTool("listCustomerRequests", {
    title: "List customer requests",
    description:
      "Quote requests and repeat-order requests customers sent from their order-status link, " +
      "newest first (at most 500): what they want, quantities, date wanted, who asked, the " +
      "account's credit status, and the quote or order it became. Pass status new for those " +
      "still waiting for an answer; also by kind (quote or order) or customerCode. acceptQuoteRequest " +
      "and acceptOrderRequest (runChange) take one on; declining one replies to the customer, so " +
      "it is done in RL One (Sales, Customer requests).",
  }),
  readTool("listCreditOverrides", {
    title: "List credit overrides",
    description:
      "Permissions given to let one order or one shipment through for a customer on stop, " +
      'newest first (at most 500): customer, kind ("order", or "despatch" for one shipment), reason, who gave it, and ' +
      "the order or BOL that used it. Filter by customerCode or status: open (not used yet), " +
      "used or cancelled. Giving one is done in RL One.",
  }),
  writeTool("createCrmTask", {
    title: "Add a CRM task",
    description:
      "Adds a follow-up for a customer, due on a date (dueOn). taskTypeCode is a code from " +
      "listReferenceCodes (kind crm_task_type). It is assigned to the signed-in person unless " +
      "assignedTo gives someone else's email (from listStaffDirectory) or null for nobody. " +
      "specNo ties it to one of that customer's items; ratingPct is the chance of winning, 0 to " +
      "100. Look in listCrmTasks for the customer first, so the same follow-up isn't added twice." +
      CONFIRM,
    destructive: false,
    idempotent: false,
  }),
  writeTool("updateCrmTask", {
    title: "Change a CRM task",
    description:
      "Changes an open CRM task by its id (from listMyCrmTasks or listCrmTasks): move its due " +
      "date, give it to someone else (assignedTo: a staff email, or null for nobody), or change " +
      "its type, notes or rating. Only the fields given change; notes replaces the whole text, " +
      "so include what should stay. A completed task can't be changed, and the customer and " +
      "item can't be. To finish a task use completeCrmTask." +
      CONFIRM,
    destructive: true,
    idempotent: true,
  }),
  writeTool("completeCrmTask", {
    title: "Complete a CRM task",
    description:
      "Marks an open CRM task done, with what happened (completionNote). It can't be reopened. " +
      "followUp adds the next task in the same step: its type code, due date and notes, for the " +
      "same customer and item (but not tied to the quote, if the task was about one) and the " +
      "same person unless assignedTo says otherwise. " +
      "specStatus also changes the item the task is about, so use it only when the person asks " +
      "for that: live puts its latest version live (it must be approved), dead marks it lost, " +
      "with lostReasonCode from listReferenceCodes (kind lost_reason). quoteStatus lost does the " +
      "same for the quote a task is about: the customer said no. Leave both out to only " +
      "complete the task." +
      CONFIRM,
    destructive: true,
    idempotent: true,
  }),
  writeTool("logCustomerActivity", {
    title: "Log a customer contact",
    description:
      "Adds an entry to a customer's contact log: a call, visit, email or meeting that has " +
      "happened. occurredOn is the day it happened (today unless given; never a later day), " +
      "contactId who they spoke to (from listContacts), outcomeCode a code from " +
      "listReferenceCodes (kind outcome), notes what was said. followUp also adds a CRM task " +
      "for the next step (type code, due date, notes), assigned to the signed-in person unless " +
      "assignedTo says otherwise. An entry can't be edited or deleted afterwards." +
      CONFIRM,
    defaults: ({ today }) => ({ occurredOn: today }),
    destructive: false,
    idempotent: false,
  }),
  writeTool("createContact", {
    title: "Add a contact",
    description:
      "Adds a person to a customer (customerCode): surname is required; forename, job title, " +
      "phone, mobile, email and notes are optional. excludeFromMailshots true leaves them out " +
      "of marketing. getsInvoices, getsAcknowledgements, getsPickupNotices and getsPriceLetters true make them " +
      "who staff are offered when they email that document. Check listContacts first, so nobody is added twice." +
      CONFIRM,
    destructive: false,
    idempotent: false,
  }),
  writeTool("updateContact", {
    title: "Change a contact",
    description:
      "Changes a customer's contact by its id (from listContacts): name, job title, phone, " +
      "mobile, email, notes, mailshot setting, or which documents they are offered " +
      "(getsInvoices, getsAcknowledgements, getsPickupNotices, getsPriceLetters). Only the fields given change, each replacing " +
      "what was there; an empty string clears one (not the surname)." +
      CONFIRM,
    destructive: true,
    idempotent: true,
  }),
  writeTool("createCustomer", {
    title: "Add a customer or prospect",
    description:
      "Opens an account. code is new, up to 10 capital letters and digits, and hard to change " +
      "later: propose one like those listCustomers shows and let the person choose. accountType " +
      "is customer (the default) or prospect, for somebody only asking for prices. Give the " +
      "address in addressLines, city, region (province or state, two letters: AB, WA) and postcode, with phone and " +
      "email. shipTo adds a delivery address when goods go elsewhere, buyer the first contact. " +
      "repCode, taxCode, deliveryCode and other codes are from listReferenceCodes. Search " +
      "listCustomers by name first, so no account is opened twice. Leave credit limit, credit " +
      "status and terms out unless the person gives them." +
      CONFIRM,
    destructive: false,
    idempotent: false,
  }),
  writeTool("updateCustomer", {
    title: "Change a customer",
    description:
      "Changes an account by its code: name, address, phone, email, rep, tax and delivery codes, " +
      "delivery instructions, terms, credit limit and status, notes, or inactive. Only the " +
      "fields given change, each replacing all that was there: to add to notes, read them with " +
      "getCustomer and send them back with the addition. null clears a code. moveFollowUps, " +
      "with a new repCode, gives the new rep the account's open follow-ups. creditStatus stops " +
      "or frees every order of theirs: change it only when asked in so many words. After changing " +
      "the name or address, run listPurchaseOrdersSentToOldAddress (runLookup) with customerCode: " +
      "each PO it lists is with a supplier who has the old one, so tell the person." +
      CONFIRM,
    destructive: true,
    idempotent: true,
  }),
  writeTool("createDeliveryAddress", {
    title: "Add a delivery address",
    description:
      "Adds a delivery address to a customer (customerCode), with the next free number: name (the " +
      "site or who receives it), addressLines, city, region (two letters: AB, WA), postcode, phone, contactName and " +
      "contactEmail. isDefault true makes it where new orders go, instead of the present one. " +
      "taxCode overrides the account's for goods sent there. Check listDeliveryAddresses first." +
      CONFIRM,
    destructive: false,
    idempotent: false,
  }),
  writeTool("updateDeliveryAddress", {
    title: "Change a delivery address",
    description:
      "Changes a delivery address by its id (from listDeliveryAddresses); only the fields given " +
      "change. active false retires it. Orders already going there show the new address. After " +
      "changing where it is, run listPurchaseOrdersSentToOldAddress (runLookup) with " +
      "deliveryAddressId: each PO it lists is with a supplier who has the old one, so tell the " +
      "person." +
      CONFIRM,
    destructive: true,
    idempotent: true,
  }),
];
