CREATE TABLE "postgres_writers" (
	"connection_id" uuid PRIMARY KEY NOT NULL,
	"username" text NOT NULL,
	"password" jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE "postgres_writers" ADD CONSTRAINT "postgres_writers_connection_id_data_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."data_connections"("id") ON DELETE cascade ON UPDATE no action;