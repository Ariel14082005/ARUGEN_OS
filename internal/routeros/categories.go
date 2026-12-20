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
