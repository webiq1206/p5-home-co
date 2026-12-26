// One read-only rule for the review list, company warnings and both bill scans.
// t is the mirrored transaction. l.line_no is one-based, not the QBO line ID.
// Grouped and non-posting rows would make the ordinal ambiguous. Leave them open.
// Cost answers persist across an edit to a *different* line only if the original
// line ID and its financial context are unchanged. No receipt text is copied to
// the audit evidence. An unexplained version change still needs a fresh check.
export type CostState=string;
const digest=(expression:string)=>"encode(sha256(convert_to(("+expression+")::text,'UTF8')),'hex')";
export const costLineEvidenceSql=digest(`jsonb_build_array(
  t.raw - ARRAY['SyncToken','MetaData','TotalAmt','Balance','Line']::text[],x,
  ac.name,to_jsonb(ac)->'account_type',to_jsonb(ac)->'active')`);
export const costSiblingsSql=digest(`(t.raw->'Line') - (l.line_no::int-1)`);
export const safeLinesSql = `CASE WHEN jsonb_typeof(t.raw->'Line')='array' THEN t.raw->'Line' ELSE '[]'::jsonb END`;
export const costStateSql = `(
  SELECT COALESCE(
    (SELECT CASE
        WHEN a.next ? 'basis' AND (
          a.next->>'basis' IS DISTINCT FROM ${costLineEvidenceSql}
          OR (a.next->>'version' IS DISTINCT FROM t.raw->>'SyncToken'
              AND (a.next->>'siblings' IS NOT DISTINCT FROM ${costSiblingsSql}
                OR (a.next->>'version')::numeric >= (t.raw->>'SyncToken')::numeric)))
        THEN 'changed'
        WHEN a.action='cost_shared' THEN 'confirmed'
        WHEN a.action='cost_job' THEN 'job:'||(a.next->>'job')
        WHEN a.action='cost_unsure' THEN 'unsure'
        ELSE 'review' END||'#'||a.id::text
       FROM finance_audit a
       WHERE a.object_kind='shared_cost'
         AND a.object_id IN (
           concat_ws(':',t.txn_type,t.qbo_id,x->>'Id'),
           concat_ws(':',t.txn_type,t.qbo_id,x->>'Id',t.raw->>'SyncToken'))
         AND a.next->>'realm'=(SELECT realm_id FROM qbo_connection WHERE id=1)
       ORDER BY a.id DESC LIMIT 1),
    CASE WHEN lower(btrim(coalesce(x->>'Description',''))) ~
        '^([[:alnum:] &’''-]+, [[:alpha:] ]+[.] )?((general )?(handyman )?(materials|supplies) (for use |shared )?across jobs|shared (expense|supplies|materials|across jobs)|general business use|company overhead)[.]?$'
      OR lower(btrim(coalesce(ac.raw->>'FullyQualifiedName',ac.name,d#>>'{AccountRef,name}'))) ~ '(^|:)supplies & materials - not job specific$'
      OR (jsonb_array_length(${safeLinesSql})=1 AND nullif(btrim(x->>'Description'),'') IS NULL
          AND lower(btrim(t.raw->>'PrivateNote')) ~ '^(shared (supplies|materials|expense|across jobs)|general business use|company overhead)[.]?$')
      THEN 'note' ELSE 'open' END)
  FROM (SELECT t.raw->'Line'->(l.line_no::int-1) AS x) src
  CROSS JOIN LATERAL (SELECT x->(x->>'DetailType') AS d) detail
  LEFT JOIN qbo_account ac ON ac.qbo_id=d#>>'{AccountRef,value}'
  WHERE t.txn_type IN ('Bill','Purchase') AND t.total>0
    AND t.raw->>'Id'=t.qbo_id AND t.raw->>'SyncToken' ~ '^[0-9]+$'
    AND NOT (t.raw ?| ARRAY['ProjectRef','CustomerRef'])
    AND coalesce(t.raw->>'Credit','false')='false'
    AND coalesce(t.raw->>'sparse','false')='false'
    AND coalesce(t.raw->>'TxnStatus',t.raw->>'status','') !~* 'void|deleted'
    AND x->>'Id' ~ '^[0-9]+$' AND x->>'Amount' ~ '^[0-9]+([.][0-9]+)?$'
    AND (d#>>'{AccountRef,value}' IS NOT NULL OR d#>>'{ItemRef,value}' IS NOT NULL)
    AND NOT (d ?| ARRAY['CustomerRef','ProjectRef'])
    AND coalesce(d->>'BillableStatus','NotBillable')='NotBillable'
    AND coalesce(ac.raw->>'FullyQualifiedName',ac.name,d#>>'{AccountRef,name}',d#>>'{ItemRef,name}','') !~* 'uncategorized|ask my accountant|unassigned|suspense|miscellaneous'
    AND 1=(SELECT count(*) FROM jsonb_array_elements(${safeLinesSql}) e WHERE e->>'Id'=x->>'Id')
    AND NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(${safeLinesSql}) e
      WHERE coalesce(e->>'DetailType','') NOT IN ('AccountBasedExpenseLineDetail','ItemBasedExpenseLineDetail'))
)`;

// Null means there is no safe classification. In particular, bool_and must not
// silently discard an unknown line, even if every other line has a customer.
export const sharedLineSql = `coalesce(split_part(${costStateSql},'#',1) IN ('note','confirmed'),false)`;
export const billCoveredSql = `EXISTS (
  SELECT 1 FROM qbo_txn_line l
  WHERE l.txn_type=t.txn_type AND l.qbo_id=t.qbo_id
  GROUP BY l.qbo_id
  HAVING bool_and(NULLIF(trim(l.customer_qbo_id),'') IS NOT NULL OR ${sharedLineSql})
    AND sum(l.amount)=t.total
)`;
