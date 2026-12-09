CREATE TABLE `rsm_agent_install` (
	`origin` text NOT NULL,
	`user_id` text NOT NULL,
	`tenant_id` text NOT NULL,
	`agent_id` text NOT NULL,
	`revision` text NOT NULL,
	CONSTRAINT `rsm_agent_install_pk` PRIMARY KEY(`origin`, `user_id`, `tenant_id`, `agent_id`)
);
