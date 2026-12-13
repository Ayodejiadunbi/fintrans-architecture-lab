export const applications = [
    'FinTrans Banking', 'FinTrans Connect', 'FinTrans Express', 'FinTrans Global Finance',
    'FinTrans Pay', 'FinTrans Cards', 'FinTrans Insights', 'FinTrans AI'
];

export const modules = [
    { id:'overview', title:'Operations Overview' },
    { id:'customers', title:'Customer Management', permission:'customers.read', columns:['display_name','contact_verified','is_active','created_at'] },
    { id:'transactions', title:'Banking Operations', permission:'transactions.read', columns:['reference','transaction_type','status','currency','amount','created_at'] },
    { id:'remittance', title:'Connect & Remittance', permission:'connect.read', columns:['id','status','initiated_at'] },
    { id:'fx', title:'Global Finance & FX', permission:'fx.read', columns:['kind','source_currency','destination_currency','principal','fee','completed_at'] },
    { id:'payments', title:'Payments & Merchants', permission:'payments.read', columns:['id','currency','amount','completed_at'] },
    { id:'cards', title:'Cards Management', permission:'cards.read', columns:['id','status','currency','spending_limit','created_at'] },
    { id:'insights', title:'Financial Insights', permission:'metrics.read', metrics:true },
    { id:'ai', title:'AI Management', planned:true },
    { id:'compliance', title:'Compliance & KYC', permission:'compliance.read', columns:['display_name','residence_country_code','kyc_status','aml_status','contact_verified'] },
    { id:'fraud-intake', title:'Fraud & Risk', permission:'fraud.read', columns:['id','status','created_at'] },
    { id:'disputes', title:'Disputes & Refunds', permission:'disputes.read', columns:['id','kind','status','opened_at'] },
    { id:'support', title:'Customer Support', permission:'support.read', columns:['id','category','status','created_at'] },
    { id:'treasury', title:'Treasury & Reconciliation', permission:'treasury.read', columns:['id','available'] },
    { id:'audit', title:'Security & Audit', permission:'audit.read', columns:['event','actor','resource','occurred_at','correlation_id'] },
    { id:'staff', title:'Staff & Permissions', permission:'staff.read', columns:['display_name','role','suspended_at'] },
    { id:'health', title:'System Monitoring', permission:'health.read', health:true },
    { id:'settings', title:'Settings', planned:true }
];

export const permitted = (permissions, item) => !item.permission || permissions.includes(item.permission);
