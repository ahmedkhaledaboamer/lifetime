import type { DocType, Doc } from '../engine/core';
import type { ModuleKey } from '../data/masters';

export interface ListDef { title: string; type: DocType; module: ModuleKey; filter?: (d: Doc) => boolean; newKind?: string; party?: 'Customer' | 'Supplier'; sub: string; statuses?: string[] }
export const LISTS: Record<string, ListDef> = {
  quotations: { title: 'Quotations', type: 'Quotation', module: 'sales', newKind: 'quotation', party: 'Customer', sub: 'Price offers to customers. Convert an accepted quotation into a sales order.' },
  'sales-orders': { title: 'Sales Orders', type: 'Sales Order', module: 'sales', newKind: 'sales-order', party: 'Customer', sub: 'Confirmed customer orders, checked against credit limits.' },
  'delivery-notes': { title: 'Delivery Notes', type: 'Delivery Note', module: 'sales', party: 'Customer', sub: 'Goods dispatched from the warehouse. Stock and cost of sales post on delivery.' },
  'sales-invoices': { title: 'Sales Invoices', type: 'Sales Invoice', module: 'sales', newKind: 'sales-invoice', party: 'Customer', filter: (d) => !d.isReturn, sub: 'Tax invoices issued to customers. Posts receivables, revenue and output VAT.' },
  'sales-returns': { title: 'Sales Returns & Credit Notes', type: 'Sales Invoice', module: 'sales', party: 'Customer', filter: (d) => !!d.isReturn, sub: 'Credit notes against original invoices. Returned stock goes back to the warehouse.' },
  'material-requests': { title: 'Material Requests', type: 'Material Request', module: 'purchase', newKind: 'material-request', sub: 'Internal requests to buy stock, raised manually or from reorder levels.' },
  rfqs: { title: 'Requests for Quotation', type: 'Request for Quotation', module: 'purchase', sub: 'Price requests sent to several suppliers.' },
  'supplier-quotations': { title: 'Supplier Quotations', type: 'Supplier Quotation', module: 'purchase', party: 'Supplier', sub: 'Prices received from suppliers against an RFQ.' },
  'purchase-orders': { title: 'Purchase Orders', type: 'Purchase Order', module: 'purchase', newKind: 'purchase-order', party: 'Supplier', sub: 'Orders placed with suppliers. Large orders go through approval.' },
  'purchase-receipts': { title: 'Purchase Receipts', type: 'Purchase Receipt', module: 'purchase', party: 'Supplier', sub: 'Goods received into the warehouse against a purchase order.' },
  'purchase-invoices': { title: 'Purchase Invoices', type: 'Purchase Invoice', module: 'purchase', party: 'Supplier', sub: 'Supplier bills. Posts payables and input VAT.' },
  'landed-costs': { title: 'Landed Cost Vouchers', type: 'Landed Cost Voucher', module: 'purchase', sub: 'Freight, customs and clearing charges added to the cost of imported stock.' },
  'stock-entries': { title: 'Stock Entries', type: 'Stock Entry', module: 'inventory', newKind: 'stock-transfer', sub: 'Transfers between warehouses, issues and receipts.' },
  'stock-reconciliations': { title: 'Stock Reconciliation', type: 'Stock Reconciliation', module: 'inventory', newKind: 'stock-reconciliation', sub: 'Physical count adjustments. Differences post to stock adjustment.' },
  journals: { title: 'Journal Entries', type: 'Journal Entry', module: 'finance', newKind: 'journal', sub: 'Manual double-entry postings. Debits must equal credits.' },
  payments: { title: 'Payment Entries', type: 'Payment Entry', module: 'finance', newKind: 'payment-receive', sub: 'Customer receipts and supplier payments, allocated against invoices.' },
  'advance-invoices': { title: 'Advance Invoices', type: 'Advance Invoice', module: 'sales', party: 'Customer', sub: 'Advances billed against sales orders before delivery. The final invoice deducts them automatically.' },
  'sales-return-orders': { title: 'Sales Return Orders', type: 'Sales Return Order', module: 'sales', party: 'Customer', sub: 'Customer return requests. Receiving the goods posts the credit note.' },
  'rebate-notes': { title: 'Rebate Credit Notes', type: 'Rebate Note', module: 'sales', party: 'Customer', sub: 'Volume rebates credited to customers. Reduces revenue and output VAT.' },
  'service-notes': { title: 'Service Completion Notes', type: 'Service Note', module: 'sales', newKind: 'service-note', party: 'Customer', sub: 'Completed service visits: labour and parts used. Billed with a sales invoice.' },
  'purchase-return-orders': { title: 'Purchase Return Orders', type: 'Purchase Return Order', module: 'purchase', party: 'Supplier', sub: 'Goods agreed to go back to the supplier. Dispatching posts the debit note.' },
  'purchase-returns': { title: 'Purchase Returns & Debit Notes', type: 'Purchase Return', module: 'purchase', party: 'Supplier', sub: 'Goods returned to suppliers. Reduces stock, the payable and input VAT.' },
  'expense-vouchers': { title: 'Expense Vouchers', type: 'Expense Voucher', module: 'finance', newKind: 'expense', sub: 'Expenses paid from cash or bank, including sales and purchase expenses linked to their documents.' },
  'prepaid-expenses': { title: 'Prepaid Expenses', type: 'Prepaid Expense', module: 'finance', newKind: 'prepaid', sub: 'Costs paid in advance and released to the P&L month by month.' },
  'cash-transfers': { title: 'Cash & Bank Transfers', type: 'Cash Transfer', module: 'finance', newKind: 'cash-transfer', sub: 'Money moved between cash and bank accounts.' },
  'payment-requests': { title: 'Payment Requests', type: 'Payment Request', module: 'finance', newKind: 'payment-request', party: 'Supplier', sub: 'Supplier payments waiting for Finance approval before release.' },
};
export const kindModule = (k: string): ModuleKey => LISTS[k]?.module ?? 'dashboard';
const TYPE_TO_KIND: Partial<Record<DocType, string>> = Object.fromEntries(Object.entries(LISTS).filter(([k]) => k !== 'sales-returns').map(([k, v]) => [v.type, k]));
export const listFor = (d: Doc) => (d.type === 'Sales Invoice' && d.isReturn ? 'sales-returns' : TYPE_TO_KIND[d.type]);
export const TYPE_MODULE: Record<DocType, ModuleKey> = {
  Quotation: 'sales', 'Sales Order': 'sales', 'Delivery Note': 'sales', 'Sales Invoice': 'sales', 'Payment Entry': 'finance', 'Material Request': 'purchase',
  'Request for Quotation': 'purchase', 'Supplier Quotation': 'purchase', 'Purchase Order': 'purchase', 'Purchase Receipt': 'purchase', 'Purchase Invoice': 'purchase',
  'Landed Cost Voucher': 'purchase', 'Stock Entry': 'inventory', 'Stock Reconciliation': 'inventory', 'Journal Entry': 'finance', 'Payment Request': 'finance',
  'Advance Invoice': 'sales', 'Sales Return Order': 'sales', 'Rebate Note': 'sales', 'Service Note': 'sales', 'Purchase Return Order': 'purchase', 'Purchase Return': 'purchase',
  'Expense Voucher': 'finance', 'Prepaid Expense': 'finance', 'Cash Transfer': 'finance',
};
