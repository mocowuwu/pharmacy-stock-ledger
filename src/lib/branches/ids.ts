/**
 * The clinic every install starts with, and the one everything recorded before
 * there were several belongs to. Its id is fixed so the migration can use it as
 * the default of a column: the past is filed without rewriting a row, which the
 * ledger does not allow.
 */
export const MAIN_BRANCH_ID = "00000000-0000-4000-8000-000000000001";
