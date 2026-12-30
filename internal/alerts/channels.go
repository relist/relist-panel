package alerts

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"time"
)

// The types of a Notification channel.
const (
	TypeTelegram = "telegram"
	TypeDiscord  = "discord"
	TypeWebhook  = "webhook"
)

// Channel is one Notification channel. Secret is a Telegram bot token, or the
// whole URL of a Discord or generic webhook; it and SigningSecret never leave
// the panel except to the channel itself.
type Channel struct {
	ID            int64
	Name, Type    string
	ChatID        string // Telegram
	TopicID       string // Telegram, "" for none
	Host          string // Discord and webhook: all of the URL that is shown
	Secret        string
	SigningSecret string // webhook, "" for unsigned
	Kinds         []Kind
	LastTestAt    *time.Time
	LastTestOK    bool
	LastTestError string
	LastDelivery  *Delivery // the Notification that was sent or given up last
}

// Delivery is how one Notification to a channel ended.
type Delivery struct {
	At    time.Time
	OK    bool
	Error string
}

type channelConfig struct {
	ChatID  string `json:"chatId,omitempty"`
	TopicID string `json:"topicId,omitempty"`
	Host    string `json:"host,omitempty"`
}

func (c Channel) configJSON() string {
	b, _ := json.Marshal(channelConfig{ChatID: c.ChatID, TopicID: c.TopicID, Host: c.Host})
	return string(b)
}

const channelQuery = `SELECT c.id, c.name, c.type, c.config, c.secret, c.signing_secret, c.kinds,
	c.last_test_at, c.last_test_ok, c.last_test_error, n.finished_at, n.status, n.error
	FROM notification_channels c LEFT JOIN notifications n ON n.id =
		(SELECT id FROM notifications WHERE channel_id = c.id AND status <> 'pending' ORDER BY finished_at DESC, id DESC LIMIT 1)`

func scanChannel(row scanner) (Channel, error) {
	var c Channel
	var config, kinds string
	var testAt, finishedAt sql.NullInt64
	var status, deliveryError sql.NullString
	err := row.Scan(&c.ID, &c.Name, &c.Type, &config, &c.Secret, &c.SigningSecret, &kinds,
		&testAt, &c.LastTestOK, &c.LastTestError, &finishedAt, &status, &deliveryError)
	if errors.Is(err, sql.ErrNoRows) {
		return Channel{}, ErrNotFound
	}
	if err != nil {
		return Channel{}, err
	}
	var cfg channelConfig
	if err := json.Unmarshal([]byte(config), &cfg); err != nil {
		return Channel{}, fmt.Errorf("notification channel %d: %w", c.ID, err)
	}
	c.ChatID, c.TopicID, c.Host = cfg.ChatID, cfg.TopicID, cfg.Host
	var stored []Kind
	if err := json.Unmarshal([]byte(kinds), &stored); err != nil {
		return Channel{}, fmt.Errorf("notification channel %d: %w", c.ID, err)
	}
	c.Kinds = []Kind{}
	for _, k := range AllKinds() {
		if slices.Contains(stored, k) {
			c.Kinds = append(c.Kinds, k)
		}
	}
	c.LastTestAt = timeOf(testAt)
	if at := timeOf(finishedAt); at != nil {
		c.LastDelivery = &Delivery{At: *at, OK: status.String == statusSent, Error: deliveryError.String}
	}
	return c, nil
}

// Channels is every Notification channel, by name.
func (s *Store) Channels(ctx context.Context) ([]Channel, error) {
	rows, err := s.db.QueryContext(ctx, channelQuery+` ORDER BY c.name`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Channel{}
	for rows.Next() {
		c, err := scanChannel(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

func (s *Store) Channel(ctx context.Context, id int64) (Channel, error) {
	return scanChannel(s.db.QueryRowContext(ctx, channelQuery+` WHERE c.id = ?`, id))
}

// CreateChannel stores c with every kind on, whatever c.Kinds says.
func (s *Store) CreateChannel(ctx context.Context, c Channel, now time.Time) (Channel, error) {
	kinds, err := json.Marshal(AllKinds())
	if err != nil {
		return Channel{}, err
	}
	res, err := s.db.ExecContext(ctx, `INSERT INTO notification_channels
		(name, type, config, secret, signing_secret, kinds, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
		c.Name, c.Type, c.configJSON(), c.Secret, c.SigningSecret, string(kinds), now.Unix(), now.Unix())
	if isUnique(err) {
		return Channel{}, ErrDuplicateName
	}
	if err != nil {
		return Channel{}, err
	}
	id, err := res.LastInsertId()
	if err != nil {
		return Channel{}, err
	}
	return s.Channel(ctx, id)
}

// UpdateChannel stores c's name, settings and secrets. Its type and kinds stay
// as they are: SetKind changes a kind. A channel whose settings or secrets
// changed forgets its last Test result.
func (s *Store) UpdateChannel(ctx context.Context, c Channel, now time.Time) error {
	const same = `(config = :config AND secret = :secret AND signing_secret = :signing)` // as stored before
	res, err := s.db.ExecContext(ctx, `UPDATE notification_channels
		SET last_test_at = CASE WHEN `+same+` THEN last_test_at END, last_test_ok = last_test_ok AND `+same+`,
			last_test_error = CASE WHEN `+same+` THEN last_test_error ELSE '' END,
			name = :name, config = :config, secret = :secret, signing_secret = :signing, updated_at = :now WHERE id = :id`,
		sql.Named("name", c.Name), sql.Named("config", c.configJSON()), sql.Named("secret", c.Secret),
		sql.Named("signing", c.SigningSecret), sql.Named("now", now.Unix()), sql.Named("id", c.ID))
	if isUnique(err) {
		return ErrDuplicateName
	}
	return changedOne(res, err)
}

// DeleteChannel removes a channel and every Notification of it.
func (s *Store) DeleteChannel(ctx context.Context, id int64) error {
	return changedOne(s.db.ExecContext(ctx, `DELETE FROM notification_channels WHERE id = ?`, id))
}

// SetKind turns one kind on or off in one statement on the stored list, so two
// quick ticks or two Admins cannot undo each other. The last kind stays:
// ErrLastKind.
func (s *Store) SetKind(ctx context.Context, id int64, k Kind, on bool, now time.Time) error {
	query := `UPDATE notification_channels
		SET kinds = (SELECT json_group_array(value) FROM json_each(kinds) WHERE value <> :kind), updated_at = :now
		WHERE id = :id AND EXISTS (SELECT 1 FROM json_each(kinds) WHERE value <> :kind)`
	if on {
		query = `UPDATE notification_channels SET kinds = json_insert(kinds, '$[#]', :kind), updated_at = :now
			WHERE id = :id AND NOT EXISTS (SELECT 1 FROM json_each(kinds) WHERE value = :kind)`
	}
	res, err := s.db.ExecContext(ctx, query, sql.Named("kind", string(k)), sql.Named("now", now.Unix()), sql.Named("id", id))
	if err := changedOne(res, err); !errors.Is(err, ErrNotFound) {
		return err
	}
	// No row changed: the channel is gone, k was already on, or k is the last.
	if _, err := s.Channel(ctx, id); err != nil {
		return err
	}
	if on {
		return nil
	}
	return ErrLastKind
}

// SetTest records what Send test found.
func (s *Store) SetTest(ctx context.Context, id int64, ok bool, msg string, now time.Time) error {
	return changedOne(s.db.ExecContext(ctx, `UPDATE notification_channels
		SET last_test_at = ?, last_test_ok = ?, last_test_error = ? WHERE id = ?`, now.Unix(), ok, msg, id))
}
