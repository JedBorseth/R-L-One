import { CONFIRM, type McpTool, PAGE, readTool, writeTool } from "../tool.ts";

/** What customers were unhappy with, and what was done about it. */
export const COMPLAINT_TOOLS: ReadonlyArray<McpTool> = [
  readTool("pageComplaints", {
    name: "listComplaints",
    title: "Find customer complaints",
    description:
      "What customers complained about, newest first: the order or BOL, the reason, the notes, " +
      "the outcome, and in links the return, redo order, redo job and credit note that put it " +
      "right. status is open or closed. Filter by customerCode, orderNo, despatchNo, returnNo, " +
      "reasonCode (listReferenceCodes kind complaint_reason names them) or dates (raisedFrom, " +
      "raisedTo). If next isn't null there are more: pass it as after.",
    defaults: { limit: PAGE },
  }),
  readTool("getComplaint", {
    title: "Get a complaint",
    description:
      "One complaint by its number: customer, order or BOL, reason, notes, outcome, who raised " +
      "and closed it, and what is linked to it. Its emails and photos are in listAttachments " +
      "(kind complaint), what staff said in listComments.",
  }),
  writeTool("createComplaint", {
    title: "Raise a complaint",
    description:
      "Records what a customer was unhappy with, from an email, a call or a visit. Find the " +
      "customer first: globalSearch with the sender's email address or its domain finds them by " +
      "contact. Then name what it is about, orderNo or despatchNo (a BOL), when they say or it " +
      "can be found from their PO number, item or date (searchSalesOrders, listDespatches); " +
      "leave both out rather than guess. reasonCode is from listReferenceCodes (kind " +
      "complaint_reason). notes is what went wrong and what they want, in a few plain sentences " +
      "with quantities. raisedOn is the day they complained, today unless given. returnNo links " +
      "goods they sent back. Look in listComplaints for the customer first, so one complaint " +
      "isn't raised twice; more about one already there goes in updateComplaint or addComment. " +
      "Then keep the email itself with addFile (kind complaint). It tells the customer nothing, " +
      "and credits, returns or remakes nothing." +
      CONFIRM,
    destructive: false,
    idempotent: false,
  }),
  writeTool("updateComplaint", {
    title: "Change or close a complaint",
    description:
      "Changes a complaint, closes it (status closed, with outcome: what was done about it) or " +
      "opens it again (status open). Only the fields given change; notes and outcome replace the " +
      "whole text, so read it with getComplaint and send what should stay. orderNo or despatchNo " +
      "null takes the order or BOL off. The customer can't be changed." +
      CONFIRM,
    destructive: true,
    idempotent: true,
  }),
  writeTool("linkComplaint", {
    title: "Link what put a complaint right",
    description:
      "Links a record of the same customer to a complaint: kind return, order (the one that " +
      "makes it again), job (a redo job) or creditNote, with its number as no. It changes " +
      "nothing on that record. A linked return's credit note shows without being linked." +
      CONFIRM,
    destructive: false,
    idempotent: true,
  }),
  writeTool("unlinkComplaint", {
    title: "Unlink a record from a complaint",
    description:
      "Takes a linked return, order, job or credit note off a complaint: linkId is the link's id " +
      "in getComplaint. The record itself is not touched, and it can be linked again." +
      CONFIRM,
    destructive: true,
    idempotent: true,
  }),
];
