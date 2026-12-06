// Calendar math in the renderer uses the device time zone; pin it so tests are deterministic.
module.exports = async () => {
  process.env.TZ = 'Asia/Seoul';
};
