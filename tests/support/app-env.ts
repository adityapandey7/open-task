// Sending a task to the client now makes real links (S42), which need the
// app's address and a secret. Tests that care about either stub their own
// value (vi.stubEnv); this only gives the rest a working default.
process.env.AUTH_SECRET ||= "t".repeat(40);
process.env.AUTH_URL ||= "http://app.example.test";
