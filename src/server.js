import { createApp } from './app.js';
import { config } from './config.js';

const settings = config();
const { app } = createApp(settings);
app.listen(settings.port, settings.host, () => {
  console.log('Fieldgate listening on http://' + settings.host + ':' + settings.port);
});
