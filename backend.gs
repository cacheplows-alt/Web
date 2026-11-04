/**
 * Google Apps Script to handle quote submissions from Cache Cow Snow Plows.
 *
 * INSTRUCTIONS:
 * 1. Open your Google Sheet.
 * 2. Go to Extensions > Apps Script.
 * 3. Paste this code into Code.gs, replacing everything.
 * 4. Click Deploy > Manage Deployments > edit existing > New Version > Deploy.
 */

function doPost(e) {
  var lock = LockService.getScriptLock();
  lock.tryLock(10000);

  try {
    var sheet = SpreadsheetApp.getActiveSpreadsheet().getActiveSheet();

    // Parse the JSON data sent from the frontend
    var data = JSON.parse(e.postData.contents);

    // Create headers if the sheet is empty
    if (sheet.getLastRow() === 0) {
      sheet.appendRow(["Timestamp", "Name", "Phone", "Email", "Address", "Service Type", "Size", "Details"]);
    }

    // Append the new quote request
    sheet.appendRow([
      new Date(),
      data.name,
      data.phone,
      data.email,
      data.address,
      data.serviceType,
      data.size,
      data.details
    ]);

    // Send Email Notification
    var recipient = Session.getActiveUser().getEmail();
    var subject = "NEW SNOW PLOW QUOTE: " + data.name;
    var body = "New Quote Request Received:\n\n" +
               "Name: "    + data.name        + "\n" +
               "Phone: "   + data.phone       + "\n" +
               "Email: "   + data.email       + "\n" +
               "Address: " + data.address     + "\n" +
               "Service: " + data.serviceType + "\n" +
               "Size: "    + data.size        + "\n" +
               "Details: " + data.details     + "\n\n" +
               "Timestamp: " + new Date().toString();

    MailApp.sendEmail(recipient, subject, body);

    return ContentService
      .createTextOutput(JSON.stringify({ "result": "success" }))
      .setMimeType(ContentService.MimeType.JSON);

  } catch (err) {
    return ContentService
      .createTextOutput(JSON.stringify({ "result": "error", "error": err.toString() }))
      .setMimeType(ContentService.MimeType.JSON);
  } finally {
    lock.releaseLock();
  }
}
