import webpush from 'web-push';
console.log(JSON.stringify(webpush.generateVAPIDKeys(), null, 2));
console.error('Store these values in the deployment secret manager; do not commit them.');
