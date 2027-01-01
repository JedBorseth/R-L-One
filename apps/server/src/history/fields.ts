import { type StaffUser, seesQuoteWorkings } from "@rl-one/domain";

/**
 * Who sees a recorded field's values in History (docs/change-history.md, "Who sees what"). A
 * field follows the page it is on: History shows its values to the staff its record's page
 * shows it to.
 */
type Visibility =
  /** Whoever may open the record. */
  | "open"
  /** Selling prices and values: `prices.view`. */
  | "price"
  /** Costs and what suppliers charge: `costs.view`. */
  | "cost"
  /** What a price makes over its cost, as a %: `costs.view` or `margins.view`. */
  | "markup"
  /** Profit margins: `margins.view`, with the prices they are on. */
  | "margin"
  /** A quote's costing, which has its costs, prices and margins together: all three. */
  | "costing"
  /** A quote's inputs and buying exchange rate: `seesQuoteWorkings`. */
  | "workings"
  /** Addresses, phone numbers, emails, contact people and credit standing: `contacts.view`. */
  | "contact"
  /** Bookkeeping that means nothing to a reader. */
  | "never";

type FieldsByVisibility = { readonly [V in Visibility]?: ReadonlyArray<string> };

const fields = (names: string): ReadonlyArray<string> => names.trim().split(/\s+/);

/**
 * Every recorded column of the tables a History panel shows, by table. A column that isn't
 * here shows only that it changed, to everyone, so a migration that adds one lists it here too
 * (`apps/server/test/change-history.test.ts` checks).
 */
export const HISTORY_FIELDS: { readonly [table: string]: FieldsByVisibility } = {
  // Who may see the file or comment at all is decided by `ChangeHistoryRepo`.
  attachments: {
    open: fields(`
      file_name size_bytes note original_quote source_path drawing revision approved_at po_line_id
    `),
  },
  comments: { open: fields("body") },
  customers: {
    open: fields(`
      code name account_type rep_code sales_coordinator_code area_code classification_code
      market_code sector_code enquiry_source_code delivery_code zone_code tax_code currency_code
      delivery_instructions delivery_restrictions tax_number email_invoices alt_code notes
      inactive no_further_contact lapsed_reason_code pipeline_stage created_by item_prefix
      apply_delivery_charge home_or_export new_customer_form_on new_customer_form_by
      converted_at converted_by converted_without_checks po_required next_item_no
      delivery_method delivery_window freight_terms call_ahead call_ahead_note house_account
      email_proof_of_delivery signed_bol_required merged_into_code merged_at merged_by
      prepay_orders carrier_name freight_class
      notify_before_shipping invoice_before_shipping
    `),
    contact: fields(`
      address_lines postcode phone fax email credit_limit credit_status payment_terms city
      region country cash_account credit_application_on credit_application_by latitude longitude
      freight_bill_to driver_note
    `),
  },
  contacts: {
    open: fields(`
      id customer_code exclude_from_mailshots gets_invoices gets_acknowledgements
      gets_pickup_notices gets_price_letters
    `),
    contact: fields("surname forename salutation job_title phone mobile email notes position fax"),
  },
  credit_overrides: {
    open: fields("id customer_code created_by"),
    contact: fields("kind reason used_at used_by used_ref cancelled_at cancelled_by"),
  },
  customer_price_bands: {
    price: fields("customer_price_id from_qty price_each"),
    cost: fields("approved_cost_each"),
  },
  customer_prices: {
    price: fields(`
      id customer_code part_id customer_part_no description currency_code live
      delivery_address_id prices_approved_at prices_approved_by started_by_order
    `),
  },
  delivery_addresses: {
    open: fields(`
      id customer_code number name is_default trade_delivery always_blind delivery_restrictions
      delivery_code zone_code active tax_code short_name carrier_name freight_class
      notify_before_shipping invoice_before_shipping
    `),
    contact: fields(`
      address_lines postcode phone city region country latitude longitude contact_name
      contact_email freight_bill_to driver_note
    `),
  },
  suppliers: {
    open: fields(`
      code name currency_code tax_code is_outworker notes inactive created_by board_min_msf
      board_tolerance_pct buyer_code home_import default_nominal
      payment_terms
      board_lead_days board_cover_weeks board_max_cover_weeks board_breaks_per_order
    `),
    cost: fields("board_small_order_premium"),
    contact: fields(`
      address_lines postcode phone fax email po_email city region country latitude longitude
    `),
  },
  supplier_addresses: {
    open: fields("id supplier_code number name active"),
    contact: fields("address_lines postcode phone city region country latitude longitude"),
  },
  supplier_contacts: {
    open: fields("id supplier_code is_main is_remittance gets_purchase_orders gets_quote_requests"),
    contact: fields(`
      surname forename salutation job_title phone mobile email notes fax contact_code
    `),
  },
  supplier_material_price_bands: {
    open: fields("supplier_material_id band_no from_ft2 to_ft2"),
    cost: fields("price_per_msf"),
  },
  supplier_materials: {
    open: fields("contract_prices id material_id supplier_code supplier_ref currency_code active"),
    cost: fields("transport_cost"),
  },
  supplier_part_prices: {
    open: fields("id supplier_code part_id unit_code pack_size supplier_ref"),
    cost: fields("price"),
  },
  specs: {
    open: fields(`
      id spec_no customer_code latest_version archived created_by item_no ai_source_file
      ai_converted_at ai_confidence ai_reviewed_at ai_reviewed_by hs_code origin_country
      min_order_qty reorder_frequency lead_time_days
    `),
    price: fields("potential_value ai_notes"),
  },
  spec_charges: {
    open: fields("id spec_version_id description unit_code"),
    price: fields("price amounts"),
  },
  spec_components: {
    open: fields(`
      spec_version_id seq component_spec_id qty_per_kit notes component_part_id supplier_code
      moq overs_pct
    `),
    cost: fields("unit_cost setup_cost"),
  },
  spec_documents: {
    open: fields(`
      id spec_id reference url notes remind_on_job_sheet remind_on_acknowledgement created_by
    `),
  },
  spec_qty_breaks: {
    open: fields("spec_version_id seq quantity"),
    price: fields("price_each price_fixed min_order_value"),
    cost: fields("total_cost_per_1000"),
    markup: fields("markup_pct"),
  },
  spec_route_ops: {
    open: fields(`
      spec_version_id seq machine_code operation_code setup_minutes run_speed operators
      outside_process_code piece
    `),
  },
  spec_samples: {
    open: fields(`
      id spec_id sample_no version_no requested_on due_on quantity notes status replied_on
      reply_notes quote_id requester_id sent_on sent_via sent_reference
    `),
    contact: fields("requested_by replied_by sent_to"),
  },
  spec_versions: {
    open: fields(`
      price_unit_code id spec_id version_no status lost_reason_code customer_ref alt_ref
      description classification_code delivery_address_id style_id length_16ths width_16ths
      depth_16ths joint closure glue_flap_16ths number_out_deckle number_out_chop die_cut
      die_ref trim_deckle_16ths trim_chop_16ths supplier_material_id stock_board_part_id
      blank_width_16ths blank_length_16ths printed print_method print_ref colours
      pallet_type_code pallet_qty bundled bundle_qty bought_in bought_in_type job_notes
      special_requirements external_notes version_reason created_by mill_scores_16ths
      cross_scores_16ths inner_sleeve inner_supplier_material_id inner_stock_board_part_id
      sheet_deckle_16ths sheet_chop_16ths sheet_custom hand_holes labels_per_pallet straps
      max_pallet_height_16ths overhang shrink_wrap shroud pallet_qty_fixed blank2_width_16ths
      blank2_length_16ths number_out_deckle2 number_out_chop2 component2_mill_scores_16ths
      component2_cross_scores_16ths component3_mill_scores_16ths component3_cross_scores_16ths
      blank_manual scores_manual sheet_manual board_combination cross_reverse_scores
      internal_notes inner_blank_width_16ths inner_blank_length_16ths inner_cross_scores_16ths
      die_cut_type die_width_16ths die_length_16ths order_across order_along
      order_trim_width_16ths order_trim_length_16ths pieces_per_unit pieces2_per_unit
      sheet2_deckle_16ths sheet2_chop_16ths partition_pieces inner_pieces
    `),
    price: fields("pallet_price"),
    cost: fields("outside_work"),
    contact: fields("contact_id"),
  },
  quotes: {
    open: fields(`
      price_unit id quote_no quote_type customer_code title quote_date valid_days status
      lost_reason_code lost_note sent_at decided_at customer_notes internal_notes notes_doc
      approval_status approval_asked spec_id sales_order_no created_by description quote_code requote_of_id
      family_id requote_reason win_rating_pct item_no item_version our_ref your_ref join_type
      printed copy_hidden_quantities copy_show_delivered copy_prices copy_note copy_special_instructions
      copy_approved_by ai_source_file ai_converted_at ai_confidence ai_reviewed_at
      ai_reviewed_by pallet_size quote_request_id new_die_needed new_plate_needed new_plate_colours length_16ths
      width_16ths depth_16ths priced_by own_terms sent_terms min_order_qty reorder_frequency
      lead_time_days rebuild_spec_version_id rebuild_notes approved_without_cost
    `),
    price: fields("price_overrides ai_notes pallet_price usd_sell"),
    costing: fields("results"),
    workings: fields("inputs fx_usdcad"),
    contact: fields("contact_id ship_to_address_id copy_attention"),
  },
  quote_price_approvals: {
    open: fields("quantity approved"),
    price: fields("unit_price min_unit_price"),
  },
  quote_set_parts: { open: fields("set_id seq per_set included_in") },
  quote_sets: { open: fields("name price_by") },
  quoting_terms_versions: { open: fields("version terms closing print_valid_until") },
  quote_requests: {
    open: fields(`
      id customer_code company title details due_on assigned_to closed_at closed_by close_note
      created_by reminded_due_on intake
    `),
    contact: fields("contact_id contact_name contact_email contact_phone"),
  },
  design_requests: {
    open: fields(`
      id status title details customer_code company spec_id style inside_size board closure
      sheet_size print sample_needed rush cad_no due_on created_by
    `),
  },
  quote_breaks: {
    open: fields("quote_id seq quantity labour_hours"),
    price: fields("calc_unit_price unit_price price_override total delivered_unit_price"),
    cost: fields("unit_cost"),
    margin: fields("margin_pct"),
  },
  sales_orders: {
    open: fields(`
      order_no customer_code order_date customer_po delivery_address_id special_instructions
      status created_by ack_sent_at ack_sent_by currency_code exchange_rate price_hold_at
      price_hold_by
    `),
    price: fields("price_hold_reason"),
    contact: fields("contact_id"),
    never: fields("ack_sent_digest ack_sent_snapshot"),
  },
  order_line_price_changes: {
    open: fields(`
      id sales_order_line_id line_no from_part_no to_part_id kind status requested_at requested_by
      decided_at decided_by
    `),
    price: fields("old_price new_price price_source price_increase_id pre_increase_price reason"),
    margin: fields("approval_why"),
  },
  order_payments: {
    open: fields(`
      id order_no received_on releases reference note created_by removed_at removed_by
      removed_reason
    `),
    price: fields("amount"),
  },
  sales_order_call_offs: {
    open: fields("id sales_order_line_id seq due_on promised_on quantity reference created_by"),
  },
  late_order_steps: {
    open: fields("sales_order_line_id next_step owner updated_by"),
  },
  sales_order_charges: {
    open: fields("id order_no description charge_type recurring invoiced"),
    price: fields("value"),
  },
  sales_order_lines: {
    open: fields(`
      price_unit_code price_source price_increase_id id order_no line_no part_id description
      order_type quantity due_on plan_on customer_po delivery_ref despatched_qty status
      created_by rolled_back_increase_id rolled_back_at rolled_back_by rollback_reason
      below_min_accepted_by exact_qty disposable_pallets v_on_flats promised_on rush
      own_ship_to delivery_address_id
    `),
    price: fields("price pre_increase_price rolled_back_from below_min_order_value pallet_price"),
    cost: fields("cost_price"),
  },
  sales_order_notes: {
    open: fields("id order_no note created_by"),
  },
  works_orders: {
    open: fields(`
      wo_no sales_order_line_id part_id quantity due_on status job_notes special_requirements
      job_sheet_printed_at completed_at created_by kit_wo_no completion_reason auto_completed
      board_required_on board_no_overage board_overage_pct spec_sample_id
      board_issue_completed_at job_sheet_void_note roll_waste_ft held_at held_by hold_reason
      cad_ready_at cad_ready_by rush split_from_wo_no merged_into_wo_no customer_return_line_id
    `),
    cost: fields("unit_cost"),
  },
  job_close_outs: {
    open: fields(`
      id wo_no planned_board_part_id actual_board_part_id board_switched planned_number_up
      actual_number_up planned_sheets issued_sheets actual_sheets planned_good booked_good
      actual_good booked_scrap actual_scrap planned_pallets booked_pallets actual_pallets
      expected_good unaccounted variance_pct tolerance_pct last_off_initials warnings reason
      created_by
    `),
  },
  job_operations: {
    open: fields(`
      id wo_no seq machine_code operation_code setup_minutes run_speed operators planned_qty
      planned_on sequence_on_day date_locked booked_qty scrapped_qty setup_hours run_hours
      down_hours completed_at outside_process_code piece
    `),
  },
  job_receipts: {
    open: fields(`
      id wo_no quantity received_at notes created_by operator_code crew_size reversal_of reason
      amends_id final_booking last_off_initials check_warnings
    `),
    cost: fields("unit_cost"),
  },
  kit_job_components: {
    open: fields("kit_wo_no seq part_id qty_per_kit bought_in supplier_code use_stock"),
    cost: fields("unit_cost"),
  },
  material_issues: {
    open: fields(`
      id wo_no pallet_id part_id quantity issued_at reversal_of created_by damaged_qty short_qty
      notes substitute
    `),
    cost: fields("unit_cost"),
  },
  production_bookings: {
    open: fields(`
      id job_operation_id good_qty scrap_qty setup_hours run_hours down_hours reason_code
      operator_code booked_at notes corrects_id created_by downtime_reason_code
      waste_reason_code crew_size timer_id
    `),
  },
  purchase_orders: {
    open: fields(`
      po_no type category supplier_code supplier_address_id deliver_to
      customer_delivery_address_id sales_order_no order_date currency_code notes status
      created_by exchange_rate printed_at printed_by unlocked_at unlocked_by supplier_order_no
      supplier_request_no
    `),
  },
  purchase_order_lines: {
    open: fields(`
      price_basis discount_pct expense_cost_centre id po_no line_no part_id description quantity
      unit_code sheet_ft2 due_on works_order_no sales_order_line_id received_qty status
      completed_at expense_department expense_nominal pack_size supplier_ref job_operation_id
      step_qty_each in_sheets acknowledged_at acknowledged_by collection_status collection_status_at
      collection_status_by tooling_kind tooling_id tooling_number tooling_die_type
      tooling_colours tooling_spec_ids mill_scores_16ths with_mill_scores tooling_repair
      tooling_number_up tooling_width_16ths tooling_length_16ths tooling_sheet_width_16ths
      tooling_sheet_length_16ths tooling_board tooling_matches tooling_check_note
      tooling_checked_by tooling_checked_at
      sent_item_code
    `),
    cost: fields("price expected_value"),
  },
  despatch_notes: {
    open: fields(`
      despatch_no customer_code delivery_address_id despatch_date narrative haulier status
      created_by blind gross_weight net_weight volume delivery_method delivery_window
      freight_terms call_ahead call_ahead_note pallet_count pallet_groups freight_method
      freight_description freight_reason freight_invoice_line_id pro_number freight_class declared_value
      ready_for_pickup_at ready_for_pickup_by customer_notified invoice_sent_first
      proof_on_file_at proof_on_file_by
      board_tags off_trip_no off_trip_date
    `),
    price: fields("freight_amount"),
    contact: fields("freight_bill_to driver_note appointment"),
  },
  despatch_lines: {
    open: fields(`
      id despatch_no sales_order_line_id part_id quantity complete_line call_off_id pallet_count
      drop_ship prebilled_qty pallet_groups
    `),
    price: fields("raised_from"),
  },
  despatch_pallets: {
    open: fields("despatch_line_id pallet_id quantity"),
  },
  despatch_proofs: {
    open: fields(
      "despatch_no file_name content_type size_bytes content uploaded_by uploaded_at customer_may_see",
    ),
    never: fields("storage_key"),
  },
  invoices: {
    open: fields(`
      id invoice_no type customer_code delivery_address_id despatch_no sales_order_no
      credited_invoice_id invoice_date customer_po narrative currency_code goods_back status
      issued_at posted_at posting_ref created_by haulier note_no credit_ref invoice_only
      period_year_no period_no exchange_rate price_hold_at price_hold_by po_waived_reason
      po_waived_at po_waived_by customer_tax_number rep_code on_account old_invoice_no exported_at
      voided_at voided_by void_reason deposit_order_no replacement_invoice_id
    `),
    contact: fields("bill_to ship_to payment_terms"),
    price: fields("goods_total tax_total total price_hold_reason"),
  },
  invoice_lines: {
    open: fields(`
      price_unit_code plussage_pct discount_pct price_credit id invoice_id line_no
      sales_order_line_id despatch_line_id credited_line_id part_id description quantity
      tax_code tax_rate_pct is_charge sales_order_charge_id sales_order_no customer_po
      space_before income_account bills_ahead prebill_released_qty delivery_ref added_by_hand
      tax_credit deposit_invoice_id charge_type charge_for
    `),
    price: fields("price goods_value tax_value tax_split"),
    cost: fields("cost_price"),
  },
  complaints: {
    open: fields(`
      id customer_code order_no despatch_no reason_code notes raised_on status outcome closed_at
      closed_by created_by
    `),
  },
  complaint_links: {
    open: fields("id complaint_id return_no order_no wo_no credit_note_no created_by"),
  },
  purchase_invoices: {
    open: fields(`
      id type supplier_code invoice_no internal_ref invoice_date accounting_date due_date
      currency_code notes status posted_at posted_by posting_ref created_by credited_invoice_id unposted_at
      unposted_by unposted_reason exported_at
    `),
    never: fields("exported_fingerprint"),
  },
  purchase_invoice_lines: {
    open: fields(`
      id invoice_id grn_line_id quantity description nominal po_charge_id charge_po_no
      charge_wo_no follow_up_id po_line_id
    `),
    cost: fields("value receipt_value"),
  },
  purchase_invoice_taxes: {
    open: fields("id invoice_id tax_code"),
    cost: fields("tax_value"),
  },
  purchase_order_charges: {
    open: fields("id po_no charge_type description nominal created_by"),
    cost: fields("value"),
  },
  goods_receipts: {
    open: fields(`
      grn_no po_no supplier_advice_no received_on created_by cancelled_at cancelled_by
      cancel_reason direct_to_customer
    `),
  },
  goods_receipt_lines: {
    open: fields("id grn_no po_line_id quantity mark_complete damaged_qty damage_note"),
  },
  supplier_returns: {
    open: fields(`
      id grn_line_id quantity retain_stock expect_replacement reason returned_on created_by
      cancelled_at cancelled_by cancel_reason billed_quantity credited_quantity
    `),
  },
  pallet_credits: {
    open: fields("despatch_no quantity credit_note_id reason settled_by settled_at"),
  },
  customer_returns: {
    open: fields(`
      id despatch_no customer_code returned_on reason notes location_code reopen_lines
      credit_note_id created_by cancelled_at cancelled_by cancel_reason no_credit_reason
      no_credit_by no_credit_at taken_off_invoice_id
    `),
  },
  customer_return_lines: {
    open: fields(`
      id return_id despatch_line_id sales_order_line_id part_id quantity disposition pallet_id
    `),
    cost: fields("unit_cost"),
  },
  trips: {
    open: fields(`
      trip_no trip_date truck_code driver_code depart_at status notes dispatched_at done_at
      created_by kind
    `),
  },
  crm_tasks: {
    open: fields(`
      id customer_code task_type_code assigned_to due_on notes rating_pct completed_at
      completion_note spec_id created_by quote_id quote_follow_up reminded_due_on
    `),
  },
  parts: {
    open: fields(`
      id part_no kind description spec_version_id customer_code material_id deckle_16ths
      chop_16ths unit_code is_stock_board min_stock max_stock reorder_level active roll_grade
      roll_width_in lb_per_msf is_trim cover_weeks max_cover_weeks order_multiple
      standard_order_sheets standard_order_supplier_code warehouse_use trim_tracked
    `),
    cost: fields("sheet_cost"),
  },
  tooling: {
    open: fields(`
      id kind number description die_type colours length_16ths width_16ths number_up maker
      location condition condition_note retired_on
    `),
  },
  plate_inks: { open: fields("part_id") },
  tooling_repairs: { open: fields("note flagged_at repaired_at repaired_note po_line_id") },
  ink_parts: {
    open: fields("ink_type colour customer_code supplier_code job_qty order_qty pail_size"),
  },
  empty_pallet_sizes: { open: fields("pallet_type_code supplier_code order_qty") },
  spec_flags: {},
  item_run_notes: { open: fields("machine_code note wo_no operator_code") },
  job_rolls: { open: fields("pallet_id lin_ft used_at used_lin_ft") },
  job_rack_trim: { open: fields("po_ref note") },
  roll_supplier_rules: { open: fields("min_rolls max_rolls max_lbs") },
  board_supplier_rules: {
    open: fields(
      "min_width_16ths max_width_16ths min_length_16ths max_length_16ths notes min_msf max_msf customer_code",
    ),
  },
  supplier_sheet_limits: {
    open: fields("min_width_16ths min_length_16ths max_width_16ths max_length_16ths"),
  },
  supplier_price_changes: {
    open: fields("grade_filter flute_code reason effective_date applied_at problem"),
    cost: fields("method value rounding"),
  },
  supplier_requests: {
    open: fields(`
      supplier_code spec_id description notes reply_by sent_at sent_method replied_on reply_note
      cancelled_at quote_id reminded_reply_by group_no
    `),
    contact: fields("sent_to"),
  },
  supplier_request_items: {
    open: fields("spec_id description material_id width_16ths length_16ths"),
  },
  supplier_request_breaks: {
    open: fields("quantity unit_code item_seq price_unit_code"),
    cost: fields("price"),
  },
  delivery_board_places: { open: fields("call_off_seq lane plan_date courier_trip_id") },
  delivery_board_appointments: { open: fields("call_off_seq starts_at ends_at note") },
  delivery_board_card_tags: { open: fields("call_off_seq") },
  delivery_problem_resolutions: { open: fields("note") },
  trip_stops: { open: fields("spots called_at not_delivered_id") },
  trip_order_lines: {},
  trip_collections: { open: fields("pallets quantity collected_qty") },
  trip_collection_pallets: { open: fields("pallet_type_code pallets") },
  trip_pickups: {
    open: fields(`
      trip_no supplier_code supplier_address_id notes kind lane plan_date description pallets
      done_at
    `),
    contact: fields("address contact phone"),
  },
  trip_pickup_lines: {},
  price_increases: {
    price: fields(`
      kind name status effective_date default_pct book_code record_only include_setup notes
      applied_at grade_ids rounding style_no product_type spec_status stocked_only raised_before
      include_prospects book_pending exclude_items exclude_grades
    `),
  },
  price_increase_customers: { price: fields("pct reason") },
  // From here, what Setup screens and shared boards show (`HISTORY_AREA_TABLES`).
  machines: {
    open: fields(`
      code description operation_code cost_centre_code operators run_speed setup_minutes
      hours_per_day min_order_qty board_waste_pct capabilities planning_resource_code
      is_planning_resource planning_seq active min_sheet_width_16ths max_sheet_width_16ths
      min_sheet_length_16ths max_sheet_length_16ths min_panel_16ths max_panel_16ths
      min_chop_16ths max_chop_16ths deckle_trim_16ths chop_trim_16ths extra_operators
      extra_operators_width_16ths extra_operators_length_16ths day_start max_tools max_knives
      max_reverse_tools min_board_ft2 max_order_qty
    `),
    cost: fields("labour_rate variable_rate fixed_rate min_order_penalty"),
  },
  machine_alternates: {
    open: fields("machine_code position alternate_code min_width_16ths max_width_16ths"),
  },
  floor_problem_machines: {},
  floor_problem_recipients: {},
  sheet_request_machines: {},
  materials: {
    open: fields(`
      id grade flute_code description lbs_per_msf active board_type ect burst_lbs
      board_combination
    `),
  },
  flutes: {
    open: fields(`
      code description glue_flap_16ths thickness_16ths stack_height active board_flutes take_up
      cell_diff_from_16ths cell_diff_to_16ths
    `),
  },
  styles: {
    open: fields(`
      id style_no flute_code description flap_required two_dimensional manual_dimensions
      non_corrugated live dims_mode blank_layout flat_pct print_scores multi_depth divisions
      buffers pads slits reverse_slits stack_factor_pct
    `),
    price: fields("min_job_value"),
  },
  style_components: { open: fields("style_id component_no description quantity") },
  style_route_ops: {
    open: fields(`
      style_id seq machine_code operation_code setup_minutes run_speed operators
      outside_process_code cost_centre_code join_condition print_colours hand_holes
      component_no stock_board die_cut case_maker
    `),
  },
  company_settings: {
    open: fields(`
      id name address_lines city region postcode country phone email tax_registrations
      payment_instructions stock_board_overage_pct yield_tolerance_pct trim_min_sheets
      trim_min_width_16ths trim_min_length_16ths ink_count_days prepay_orders_default
      us_invoice_origin us_invoice_maker
    `),
    price: fields("revenue_per_labour_hour_target"),
  },
  province_tax_codes: { open: fields("tax_code") },
  system_parameters: {
    open: fields(`
      id sales_lead_days purchase_lead_days tooling_keep_months send_for_board_decision
      commission_excluded_words
    `),
  },
  // `attributes` go through `hiddenAttributes` as well: some kinds have a price in them.
  reference_codes: { open: fields("kind code description attributes sort_order active") },
  outside_process_contracts: {
    open: fields("process_code supplier_code unit_code preferred blanket_po"),
    cost: fields("cost"),
  },
  operator_accounts: { open: fields("email") },
  income_account_rules: {
    open: fields("id applies_to style_no income_account asset_account cost_account"),
  },
  item_accounts: {
    open: fields("id spec_id part_id income_account asset_account cost_account"),
  },
  item_flags: { open: fields("name colour") },
  item_type_flags: {},
  roll_grades: {
    open: fields("code description lb_per_msf caliper_pt directional supplier_code active"),
  },
  roll_grade_widths: { open: fields("min_rolls roll_lbs") },
  sheet_size_settings: {
    open: fields("target_width_16ths target_length_16ths die_trim_16ths"),
  },
  quoting_rates: { open: fields("rates_key effective_date"), cost: fields("value") },
  quoting_rates_scheduled: { open: fields("rates_key effective_date"), cost: fields("changes") },
  quoting_settings: { open: fields("id"), costing: fields("value") },
  die_types: { open: fields("name retired_at") },
  trucks: {
    open: fields(`
      code name floor_spots max_weight_lb usual_driver_code notes active registration
      vehicle_type height_ft gross_weight_lb tail_lift rear_loading short_vehicle
      pallet_length_in pallet_width_in pallet_height_in stack_high
    `),
  },
  drivers: { open: fields("code name active"), contact: fields("mobile email") },
  transport_settings: {
    open: fields(`
      id plant_lat plant_lng depart_at average_kmh road_factor stop_minutes reload_minutes
      day_ends_at
    `),
  },
  freight_settings: {
    open: fields(
      "id method single_wall_qty double_wall_qty pallet_length_in pallet_width_in fuel_pct",
    ),
    price: fields("single_wall_cost double_wall_cost"),
  },
  delivery_post_codes: {
    open: fields("postcode all_codes zone_code colour"),
    price: fields("price price_unit"),
  },
  freight_zones: { open: fields("zone_code rate_per cities"), price: fields("minimum") },
  freight_zone_rates: {
    open: fields("zone_code from_pallets"),
    price: fields("standard heavy rush"),
  },
  calendar_days: { open: fields("id machine_code day hours note catch_up day_class") },
  working_week_days: { open: fields("id machine_code weekday hours catch_up") },
  planning_settings: { open: fields("id buffer_days board_lead_days") },
  board_price_books: {
    open: fields("code name supplier_code currency effective_date active starts_on"),
    cost: fields("body"),
  },
  board_price_book_scheduled: {
    open: fields("effective_date currency reason"),
    cost: fields("body"),
  },
  staff_preferences: {
    open: fields(`
      default_location_code sales_coordinator_code print_immediately access_from access_until
      list_page_size dashboards compact_view notifications rep_code order_desk
    `),
  },
  crew_assignments: { open: fields("week_of") },
  daily_task_sheets: { open: fields("sheet") },
  delivery_board_tags: { open: fields("name colour blind delivery_window") },
  delivery_board_notes: {
    open: fields("lane note_date body colour trip_no courier_trip_id"),
  },
  delivery_courier_trips: { open: fields("trip_date carrier") },
  accounting_years: {
    open: fields("year_no structure begins_on ends_on week1_year week1_no created_by"),
  },
  accounting_periods: { open: fields("year_no period_no starts_on ends_on weeks") },
};

/**
 * What a save writes to the record itself (`note_change`), since no recorded column has it: a
 * trip's new order (`transport/tripOrder.ts`) and a document number raised by hand.
 */
const NOTED_FIELDS: ReadonlySet<string> = new Set([
  "trips.stop_order",
  "number_sequences.next_value",
]);

const visibilityOf: ReadonlyMap<string, Visibility> = new Map(
  Object.entries(HISTORY_FIELDS).flatMap(([table, groups]) =>
    Object.entries(groups).flatMap(([visibility, names]) =>
      names.map((name) => [`${table}.${name}`, visibility as Visibility] as const),
    ),
  ),
);

/**
 * Whether `user` may see what an entry of `table` is called. A name that isn't a column's
 * value says what the row points at, and a column that names its rows without being recorded
 * itself (`skipped_columns`) was chosen to; otherwise it is seen as the column is.
 */
export const mayReadLabel = (user: StaffUser, table: string, labelColumn: string | null) =>
  labelColumn === null ||
  !visibilityOf.has(`${table}.${labelColumn}`) ||
  mayRead(user, table, labelColumn);

/** Whether `user` may see the values of `field` of `table` in History. */
export const mayRead = (user: StaffUser, table: string, field: string): boolean => {
  if (NOTED_FIELDS.has(`${table}.${field}`)) return true;
  switch (visibilityOf.get(`${table}.${field}`)) {
    case "open":
      return true;
    case "price":
      return user.can("prices.view");
    case "cost":
      return user.can("costs.view");
    case "markup":
      return user.can("costs.view") || user.can("margins.view");
    case "margin":
      return user.can("prices.view") && user.can("margins.view");
    case "costing":
      return user.can("prices.view") && user.can("costs.view") && user.can("margins.view");
    case "workings":
      return seesQuoteWorkings((permission) => user.can(permission));
    case "contact":
      return user.can("contacts.view");
    default:
      return false;
  }
};
