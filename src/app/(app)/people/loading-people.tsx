export function PeopleLoading() {
  return (
    <>
      <div className="phead">
        <div>
          <h1>People</h1>
          <p role="status">Loading people...</p>
        </div>
      </div>
      <div className="plist" aria-hidden="true">
        <ul>
          {[1, 2, 3].map((row) => (
            <li className="person" key={row}>
              <div className="pid">
                <span className="skel" style={{ width: 140 }} />
                <span className="skel" style={{ width: 200 }} />
              </div>
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}
