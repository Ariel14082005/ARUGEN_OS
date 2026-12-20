package routeros

// Kategori 1-6 (M16): helper bertipe di atas Client.Get.
// Semua path sudah ada di allowlist; tidak ada menu tulis yang berbahaya.

import "context"

// Kategori 1: System & Hardware Monitor.
func (c *Client) SystemResource(ctx context.Context) ([]map[string]any, error) {
	return c.Get(ctx, "/system/resource")
}
func (c *Client) SystemHealth(ctx context.Context) ([]map[string]any, error) {
	return c.Get(ctx, "/system/health")
}
func (c *Client) Routerboard(ctx context.Context) ([]map[string]any, error) {
	return c.Get(ctx, "/system/routerboard")
}

// Kategori 2: Interface & Live Traffic.
func (c *Client) Interfaces(ctx context.Context) ([]map[string]any, error) {
	return c.Get(ctx, "/interface")
}
func (c *Client) Vlans(ctx context.Context) ([]map[string]any, error) {
	return c.Get(ctx, "/interface/vlan")
}

// Kategori 3: IP, DHCP & DNS.
func (c *Client) IPAddresses(ctx context.Context) ([]map[string]any, error) {
	return c.Get(ctx, "/ip/address")
}
func (c *Client) ARP(ctx context.Context) ([]map[string]any, error) {
	return c.Get(ctx, "/ip/arp")
}
func (c *Client) DHCPLeases(ctx context.Context) ([]map[string]any, error) {
	return c.Get(ctx, "/ip/dhcp-server/lease")
}
func (c *Client) DNSConfig(ctx context.Context) ([]map[string]any, error) {
	return c.Get(ctx, "/ip/dns")
}

// Kategori 4: Routing & Failover.
func (c *Client) Routes(ctx context.Context) ([]map[string]any, error) {
	return c.Get(ctx, "/ip/route")
}

// Kategori 5 & 6: Firewall, NAT & QoS.
func (c *Client) FirewallFilter(ctx context.Context) ([]map[string]any, error) {
	return c.Get(ctx, "/ip/firewall/filter")
}
func (c *Client) FirewallNAT(ctx context.Context) ([]map[string]any, error) {
	return c.Get(ctx, "/ip/firewall/nat")
}
func (c *Client) SimpleQueues(ctx context.Context) ([]map[string]any, error) {
	return c.Get(ctx, "/queue/simple")
}

// ---------- Kategori 7-12 (M17) ----------

// Kategori 7: Hotspot & PPPoE.
func (c *Client) PPPSecrets(ctx context.Context) ([]map[string]any, error) {
	return c.Get(ctx, "/ppp/secret")
}
func (c *Client) PPPActive(ctx context.Context) ([]map[string]any, error) {
	return c.Get(ctx, "/ppp/active")
}
func (c *Client) HotspotUsers(ctx context.Context) ([]map[string]any, error) {
	return c.Get(ctx, "/ip/hotspot/user")
}
func (c *Client) HotspotActive(ctx context.Context) ([]map[string]any, error) {
	return c.Get(ctx, "/ip/hotspot/active")
}

// Kategori 8: VPN & Tunneling.
func (c *Client) WireGuard(ctx context.Context) ([]map[string]any, error) {
	return c.Get(ctx, "/interface/wireguard")
}
func (c *Client) CloudConfig(ctx context.Context) ([]map[string]any, error) {
	return c.Get(ctx, "/ip/cloud")
}

// Kategori 9: Wireless & CAPsMAN.
func (c *Client) Wifi(ctx context.Context) ([]map[string]any, error) {
	return c.Get(ctx, "/interface/wifi")
}
func (c *Client) Wireless(ctx context.Context) ([]map[string]any, error) {
	return c.Get(ctx, "/interface/wireless")
}

// Kategori 10: Diagnostik & Tools.
// Ping hanya ke alamat yang diberikan; tidak ada akses shell.
func (c *Client) Ping(ctx context.Context, address string) (map[string]any, error) {
	if !validHost(address) {
		return nil, ErrInvalidHost
	}
	return c.Post(ctx, "/tool/ping", map[string]any{"address": address, "count": "4"})
}
func (c *Client) Netwatch(ctx context.Context) ([]map[string]any, error) {
	return c.Get(ctx, "/tool/netwatch")
}

// Kategori 11-12: Backup, Scheduler, User & Hardening.
func (c *Client) Schedulers(ctx context.Context) ([]map[string]any, error) {
	return c.Get(ctx, "/system/scheduler")
}
func (c *Client) Users(ctx context.Context) ([]map[string]any, error) {
	return c.Get(ctx, "/user")
}
func (c *Client) IPServices(ctx context.Context) ([]map[string]any, error) {
	return c.Get(ctx, "/ip/service")
}
func (c *Client) Certificates(ctx context.Context) ([]map[string]any, error) {
	return c.Get(ctx, "/certificate")
}
