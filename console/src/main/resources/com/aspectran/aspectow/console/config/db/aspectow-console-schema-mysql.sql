-----------------------
-- For Aspectow Appmon
-----------------------

-- Raw event count data (typically 5-minute intervals)
create table if not exists appmon_event_count (
    node_id varchar(50) not null comment 'Monitoring node identifier',
    group_id varchar(50) not null comment 'Monitoring node group identifier',
    app_id varchar(50) not null comment 'Application identifier',
    event_id varchar(50) not null comment 'Event identifier',
    datetime datetime not null comment 'Data point timestamp',
    total int not null comment 'Cumulative total count (Gauge)',
    delta int not null comment 'Incremental count for the interval (Counter)',
    error int not null comment 'Incremental error count for the interval',
    constraint appmon_event_count_pk primary key (node_id, app_id, event_id, datetime)
)
    engine = MyISAM
    charset = utf8mb4
    COLLATE = utf8mb4_unicode_ci
    comment = 'Raw event count data';

create index appmon_event_count_ix_group on appmon_event_count (group_id, app_id, event_id, datetime);

-- Hourly aggregated event count data
create table if not exists appmon_event_count_hourly (
    node_id varchar(50) not null comment 'Monitoring node identifier',
    group_id varchar(50) not null comment 'Monitoring node group identifier',
    app_id varchar(50) not null comment 'Application identifier',
    event_id varchar(50) not null comment 'Event identifier',
    datetime datetime not null comment 'Hourly truncated timestamp',
    total int not null comment 'Cumulative total count at the end of the hour',
    delta int not null comment 'Total incremental count for the hour',
    error int not null comment 'Total incremental error count for the hour',
    constraint appmon_event_count_hourly_pk primary key (node_id, app_id, event_id, datetime)
)
    engine = MyISAM
    charset = utf8mb4
    COLLATE = utf8mb4_unicode_ci
    comment = 'Hourly aggregated event count data';

create index appmon_event_count_hourly_ix_group on appmon_event_count_hourly (group_id, app_id, event_id, datetime);

-- Most recent event count state for incremental updates
create table if not exists appmon_event_count_last (
    node_id varchar(50) not null comment 'Monitoring node identifier',
    group_id varchar(50) not null comment 'Monitoring node group identifier',
    app_id varchar(50) not null comment 'Application identifier',
    event_id varchar(50) not null comment 'Event identifier',
    datetime datetime not null comment 'Last data point timestamp',
    total int not null comment 'Last cumulative total count',
    delta int not null comment 'Last incremental count',
    error int not null comment 'Last incremental error count',
    reg_dt datetime default current_timestamp not null comment 'Database registration timestamp',
    constraint appmon_event_count_last_pk primary key (node_id, app_id, event_id)
)
    engine = MyISAM
    charset = utf8mb4
    COLLATE = utf8mb4_unicode_ci
    comment = 'Most recent event count state';

create index appmon_event_count_last_ix_group on appmon_event_count_last (group_id, app_id, event_id);

------------------------
-- For Aspectow Console
------------------------

-- User accounts
create table if not exists asc_user (
    user_id bigint not null auto_increment,
    username varchar(50) not null unique,
    password varchar(100) not null,
    nickname varchar(50),
    email varchar(100),
    status varchar(10) default 'NORMAL' not null, -- NORMAL, LOCKED, EXPIRED
    allowed_ips varchar(500),
    ip_binding_mode varchar(10) default 'STRICT' not null, -- STRICT, RELAXED, NONE
    failed_attempts int default 0 not null,
    last_login_at datetime null,
    created_at datetime default current_timestamp not null,
    updated_at datetime default current_timestamp not null on update current_timestamp,
    primary key (user_id)
) comment = 'User accounts';

-- Roles
create table if not exists asc_role (
    role_id bigint not null auto_increment,
    role_name varchar(50) not null unique,
    description varchar(200),
    primary key (role_id)
) comment = 'Roles';

-- User-Role mapping
create table if not exists asc_user_role (
    user_id bigint not null,
    role_id bigint not null,
    primary key (user_id, role_id),
    foreign key (user_id) references asc_user(user_id) on delete cascade,
    foreign key (role_id) references asc_role(role_id) on delete cascade
) comment = 'User-Role mapping';

-- Permissions
create table if not exists asc_permission (
    perm_id bigint not null auto_increment,
    perm_code varchar(50) not null unique,
    description varchar(200),
    primary key (perm_id)
) comment = 'Permissions';

-- Role-Permission mapping
create table if not exists asc_role_permission (
    role_id bigint not null,
    perm_id bigint not null,
    primary key (role_id, perm_id),
    foreign key (role_id) references asc_role(role_id) on delete cascade,
    foreign key (perm_id) references asc_permission(perm_id) on delete cascade
) comment = 'Role-Permission mapping';

-- Login History
create table if not exists asc_login_history (
    history_id bigint not null auto_increment,
    username varchar(50) not null,
    login_at datetime default current_timestamp not null,
    ip_address varchar(45),
    country_code varchar(2),
    user_agent varchar(500),
    success_yn char(1) default 'Y' not null,
    auto_login_yn char(1) default 'N' not null,
    primary key (history_id)
) comment = 'Login History';

-- Persistent Login Tokens (Remember-Me)
create table if not exists asc_persistent_login (
    series varchar(64) not null,
    username varchar(50) not null,
    token varchar(64) not null,
    ip_address varchar(45),
    user_agent varchar(500),
    last_used datetime default current_timestamp on update current_timestamp not null,
    primary key (series)
) comment = 'Persistent Login Tokens (Remember-Me)';

-- Vault (Encrypted Tokens)
create table if not exists asc_vault (
    vault_id bigint not null auto_increment,
    label varchar(100) not null,
    token_type varchar(20) default 'SIMPLE' not null, -- SIMPLE, PERSISTENT, TIME_LIMITED
    encrypted_value varchar(500) not null,
    description varchar(500),
    valid_until datetime null,
    created_at datetime default current_timestamp not null,
    updated_at datetime default current_timestamp not null,
    primary key (vault_id)
) comment = 'Vault (Encrypted Tokens)';

-- Security Audit Log
create table if not exists asc_audit_log (
    audit_id bigint not null auto_increment,
    username varchar(50),
    event_type varchar(50) not null,
    target varchar(100),
    details varchar(1000),
    ip_address varchar(45),
    created_at datetime default current_timestamp not null,
    primary key (audit_id)
) comment = 'Security Audit Log';

-- Build & Deployment Audit History Master
create table if not exists asc_build_history (
    history_id bigint not null auto_increment,
    execution_id varchar(64) not null,
    target_node_id varchar(100) not null,
    script_name varchar(100) not null,
    requester varchar(50) default 'SYSTEM' not null,
    status varchar(20) default 'PENDING' not null, -- PENDING, RUNNING, SUCCESS, FAILED, CANCELLED, TIMEOUT
    exit_code int,
    started_at datetime default current_timestamp not null,
    finished_at datetime,
    duration_ms bigint,
    git_branch varchar(100),
    git_commit_before varchar(64),
    git_commit_after varchar(64),
    git_commit_msg varchar(500),
    integrity_hash varchar(64),
    error_summary varchar(1000),
    created_at datetime default current_timestamp not null,
    primary key (history_id),
    index idx_asc_build_hist_exec (execution_id, target_node_id)
) comment = 'Build and Deployment Audit History Master';

-- Build Console Logs
create table if not exists asc_build_log (
    log_id bigint not null auto_increment,
    history_id bigint not null,
    execution_id varchar(64) not null,
    log_content longtext,
    compressed_yn char(1) default 'N' not null,
    line_count int default 0 not null,
    byte_size bigint default 0 not null,
    created_at datetime default current_timestamp not null,
    primary key (log_id),
    foreign key (history_id) references asc_build_history(history_id) on delete cascade
) comment = 'Build and Deployment Console Output Logs';

-- User Notification Preferences
create table if not exists asc_user_notification_setting (
    user_id bigint not null,
    push_enabled char(1) default 'Y' not null,
    notify_node_status char(1) default 'Y' not null,
    notify_scheduler_fail char(1) default 'Y' not null,
    notify_build_result char(1) default 'Y' not null,
    notify_security_alert char(1) default 'Y' not null,
    notify_command_finish char(1) default 'Y' not null,
    created_at datetime default current_timestamp not null,
    updated_at datetime default current_timestamp not null,
    primary key (user_id),
    foreign key (user_id) references asc_user(user_id) on delete cascade
) comment = 'User Notification Preferences';

-- Web Push Subscriptions
create table if not exists asc_push_subscription (
    subscription_id bigint not null auto_increment,
    user_id bigint not null,
    endpoint varchar(500) not null unique,
    p256dh_key varchar(200) not null,
    auth_key varchar(100) not null,
    user_agent varchar(500),
    created_at datetime default current_timestamp not null,
    last_active_at datetime default current_timestamp not null,
    primary key (subscription_id),
    foreign key (user_id) references asc_user(user_id) on delete cascade,
    index idx_push_sub_user (user_id)
) comment = 'Web Push Subscriptions';

-- In-app Notification History
create table if not exists asc_notification_history (
    notification_id bigint not null auto_increment,
    user_id bigint not null,
    category varchar(30) not null,
    severity varchar(10) default 'INFO' not null,
    title varchar(200) not null,
    message varchar(1000) not null,
    target_url varchar(500),
    read_yn char(1) default 'N' not null,
    created_at datetime default current_timestamp not null,
    primary key (notification_id),
    foreign key (user_id) references asc_user(user_id) on delete cascade,
    index idx_notif_hist_user_read (user_id, read_yn, created_at desc)
) comment = 'In-app Notification History';

-- Web Push VAPID Key Pair (Shared across all cluster nodes)
create table if not exists asc_vapid_key (
    key_id int default 1 not null,
    public_key varchar(200) not null,
    private_key varchar(200) not null,
    created_at datetime default current_timestamp not null,
    primary key (key_id)
) comment = 'Web Push VAPID Key Pair (Shared across cluster nodes)';

-- System Global Settings
create table if not exists asc_system_setting (
    setting_key varchar(100) not null,
    setting_value varchar(500),
    description varchar(500),
    created_at datetime default current_timestamp not null,
    updated_at datetime default current_timestamp not null,
    primary key (setting_key)
) comment = 'System Global Settings';

-- Initial data
insert ignore into asc_role (role_name, description) values ('SUPER_ADMIN', 'Super administrator with full access');
insert ignore into asc_role (role_name, description) values ('ADMIN', 'Administrator with limited management access');
insert ignore into asc_role (role_name, description) values ('BUILDER', 'Build and deployment engineer');
insert ignore into asc_role (role_name, description) values ('VIEWER', 'User with read-only access');
insert ignore into asc_role (role_name, description) values ('DEMO', 'Demo user with simulation access');

insert ignore into asc_permission (perm_code, description) values ('MONITOR_VIEW', 'Access to monitoring dashboard');
insert ignore into asc_permission (perm_code, description) values ('MONITOR_CONTROL', 'Control monitoring settings');
insert ignore into asc_permission (perm_code, description) values ('USER_MANAGE', 'Manage users and roles');
insert ignore into asc_permission (perm_code, description) values ('NODE_MANAGE', 'Manage and restart cluster nodes');
insert ignore into asc_permission (perm_code, description) values ('COMMAND_EXECUTE', 'Execute remote commands');
insert ignore into asc_permission (perm_code, description) values ('BUILD_VIEW', 'View build and deployment status');
insert ignore into asc_permission (perm_code, description) values ('BUILD_EXECUTE', 'Execute build and deployment scripts');

-- Map permissions to SUPER_ADMIN
insert ignore into asc_role_permission (role_id, perm_id)
select r.role_id, p.perm_id from asc_role r cross join asc_permission p where r.role_name = 'SUPER_ADMIN';

-- Map permissions to ADMIN
insert ignore into asc_role_permission (role_id, perm_id)
select r.role_id, p.perm_id from asc_role r cross join asc_permission p
 where r.role_name = 'ADMIN' and p.perm_code in ('MONITOR_VIEW', 'COMMAND_EXECUTE', 'NODE_MANAGE', 'BUILD_VIEW', 'BUILD_EXECUTE');

-- Map permissions to BUILDER
insert ignore into asc_role_permission (role_id, perm_id)
select r.role_id, p.perm_id from asc_role r cross join asc_permission p
 where r.role_name = 'BUILDER' and p.perm_code in ('BUILD_VIEW', 'BUILD_EXECUTE');

-- Map permissions to VIEWER
insert ignore into asc_role_permission (role_id, perm_id)
select r.role_id, p.perm_id from asc_role r cross join asc_permission p
 where r.role_name = 'VIEWER' and p.perm_code in ('MONITOR_VIEW', 'BUILD_VIEW');

-- Map permissions to DEMO
insert ignore into asc_role_permission (role_id, perm_id)
select r.role_id, p.perm_id from asc_role r cross join asc_permission p where r.role_name = 'DEMO';

-- Initial Super Admin user (password: admin123)
insert ignore into asc_user (username, password, nickname, email) values ('admin', 'admin123', 'Super Admin', 'admin@aspectow.com');
insert ignore into asc_user_role (user_id, role_id)
select u.user_id, r.role_id from asc_user u, asc_role r where u.username = 'admin' and r.role_name = 'SUPER_ADMIN';

-- Initial global system settings
insert ignore into asc_system_setting (setting_key, setting_value, description) values ('alert.cpu.threshold', '85', 'Global CPU usage alert threshold percentage (10-100)');
insert ignore into asc_system_setting (setting_key, setting_value, description) values ('alert.memory.threshold', '85', 'Global memory usage alert threshold percentage (10-100)');
