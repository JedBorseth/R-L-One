import { pagedQuery } from "@/lib/paged-list";
import { editedCodesQuery, type Filters, filled, RlOneClient } from "@/rpc-client";
import { customerReturnsKey } from "./customer-returns";
import { invoicesKey } from "./invoices";

/** Complaints: what a customer was unhappy with, and what was done about it. */
export const complaintsKey = "complaints";

// A complaint shows its returns' and credit notes' status, so it follows those too.
const keys = { reactivityKeys: [complaintsKey, customerReturnsKey, invoicesKey] };

export type ComplaintFilter = Filters<"pageComplaints">;

export const complaintsList = (filter: ComplaintFilter) =>
  pagedQuery("pageComplaints", filled(filter), {
    ...keys,
    rowKey: (complaint) => complaint.complaintNo,
  });

export const complaintAtom = (complaintNo: number) =>
  RlOneClient.query("getComplaint", { complaintNo }, keys);

export const complaintReasonsAtom = editedCodesQuery("complaint_reason");

export const createComplaintAtom = RlOneClient.mutation("createComplaint");
export const updateComplaintAtom = RlOneClient.mutation("updateComplaint");
export const linkComplaintAtom = RlOneClient.mutation("linkComplaint");
export const unlinkComplaintAtom = RlOneClient.mutation("unlinkComplaint");
