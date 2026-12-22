import { Socket } from 'node:net';
Socket.prototype.connect = function () {
    throw Error('Network disabled');
};
global.fetch = async () => {
    throw Error('Network disabled');
};
