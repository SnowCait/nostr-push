CREATE TABLE subscriptions (
    pubkey BLOB NOT NULL,
    endpoint TEXT NOT NULL,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    PRIMARY KEY (pubkey, endpoint)
) STRICT;
