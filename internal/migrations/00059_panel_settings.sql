-- +goose Up
-- Settings that apply to the whole panel (ADR-0054). One row.
CREATE TABLE panel_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    boot_splash TEXT NOT NULL DEFAULT 'plain' CHECK (boot_splash IN ('plain', 'relist-chan'))
);
INSERT INTO panel_settings (id) VALUES (1);

-- +goose Down
DROP TABLE panel_settings;
