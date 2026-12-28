// Called by the Umami script before each request. The address, the title and
// the referrer can hold the name of the person that the visitor looks up.
function removePersonalData(_type, payload) {
  const { referrer } = payload;
  return {
    ...payload,
    url: location.pathname,
    title: "JOEL",
    referrer: referrer?.startsWith("http") ? new URL(referrer).origin : "",
  };
}
