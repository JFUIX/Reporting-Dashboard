import { request } from 'node:https';

export function httpsRequest(port, path, ca, headers, method) {
  return new Promise((resolve,reject) => {
    const req = request({hostname:'127.0.0.1',port,path,ca,headers,method},response => {
      const chunks = [];
      response.on('data',chunk => chunks.push(chunk));
      response.on('error',reject);
      response.on('end',() => resolve({
        status:response.statusCode, headers:response.headers, body:Buffer.concat(chunks).toString()
      }));
    });
    req.on('error',reject);
    req.end();
  });
}
