import type { ComplaintStatus, IsoDate } from "@rl-one/domain";
import { pagedQuery } from "@/lib/paged-list";
import { editedCodesQuery, filled, RlOneClient } from "@/rpc-client";
import { customerReturnsKey } from "./customer-returns";
import { invoicesKey } from "./invoices";

/** Complaints: what a customer was unhappy with, and what was done about it. */
export const complaintsKey = "complaints";

// A complaint shows its returns' and credit notes' status, so it follows those too.
const keys = { reactivityKeys: [complaintsKey, customerReturnsKey, invoicesKey] };

export interface ComplaintFilter {
  readonly customerCode?: string | undefined;
  readonly orderNo?: number | undefined;
  readonly despatchNo?: number | undefined;
  readonly returnNo?: number | undefined;
  readonly status?: ComplaintStatus | undefined;
  readonly reasonCode?: string | undefined;
  readonly raisedFrom?: IsoDate | undefined;
  readonly raisedTo?: IsoDate | undefined;
}

/** Every complaint that matches, newest first, a page at a time. */
export const complaintsList = (filter: ComplaintFilter) =>
  pagedQuery("pageComplaints", filled(filter), {
    ...keys,
    rowKey: (complaint) => complaint.complaintNo,
  });

export const complaintAtom = (complaintNo: number) =>
  RlOneClient.query("getComplaint", { complaintNo }, keys);

/** Why customers complain (Setup > Codes, Complaint reasons). */
export const complaintReasonsAtom = editedCodesQuery("complaint_reason");

export const createComplaintAtom = RlOneClient.mutation("createComplaint");
export const updateComplaintAtom = RlOneClient.mutation("updateComplaint");
export const linkComplaintAtom = RlOneClient.mutation("linkComplaint");
export const unlinkComplaintAtom = RlOneClient.mutation("unlinkComplaint");
