import { createApp } from "./app";

const app = createApp();
await app.listen(app.env.port);
