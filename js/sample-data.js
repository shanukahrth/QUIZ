/* Realistic demo questions: 5 rounds x 10 questions. [question, A, B, C, D, correct] */
window.QZ_SAMPLE = {
  title: 'Inter-School Quiz Championship',
  rounds: [
    { name: 'General Knowledge', qs: [
      ['What is the capital of Japan?', 'Seoul', 'Tokyo', 'Beijing', 'Bangkok', 'B'],
      ['How many continents are there on Earth?', '5', '6', '7', '8', 'C'],
      ['Which planet is known as the Red Planet?', 'Venus', 'Mars', 'Jupiter', 'Mercury', 'B'],
      ['What is the largest ocean on Earth?', 'Atlantic Ocean', 'Indian Ocean', 'Arctic Ocean', 'Pacific Ocean', 'D'],
      ['How many days are there in a leap year?', '364', '365', '366', '367', 'C'],
      ['Which animal is often called the "King of the Jungle"?', 'Tiger', 'Lion', 'Elephant', 'Leopard', 'B'],
      ['How many sides does a hexagon have?', '5', '6', '7', '8', 'B'],
      ['Which language has the most native speakers worldwide?', 'English', 'Spanish', 'Mandarin Chinese', 'Hindi', 'C'],
      ['What is the official currency of Japan?', 'Won', 'Yuan', 'Yen', 'Baht', 'C'],
      ['Which is the largest mammal on Earth?', 'African Elephant', 'Blue Whale', 'Giraffe', 'Hippopotamus', 'B']
    ] },
    { name: 'Science & Nature', qs: [
      ['Which gas do plants absorb from the atmosphere for photosynthesis?', 'Oxygen', 'Nitrogen', 'Carbon dioxide', 'Hydrogen', 'C'],
      ['What is the chemical formula of water?', 'CO2', 'H2O', 'O2', 'NaCl', 'B'],
      ['How many bones are there in an adult human body?', '186', '206', '226', '256', 'B'],
      ['Which planet is best known for its prominent rings?', 'Jupiter', 'Saturn', 'Uranus', 'Neptune', 'B'],
      ['What is the hardest natural substance on Earth?', 'Gold', 'Iron', 'Diamond', 'Quartz', 'C'],
      ['Which organ pumps blood around the human body?', 'Liver', 'Lungs', 'Heart', 'Kidney', 'C'],
      ['Approximately how fast does light travel in a vacuum?', '3,000 km/s', '30,000 km/s', '300,000 km/s', '3,000,000 km/s', 'C'],
      ['Which blood type is known as the universal red-cell donor?', 'A positive', 'B negative', 'AB positive', 'O negative', 'D'],
      ['Which force keeps us on the ground?', 'Magnetism', 'Friction', 'Gravity', 'Inertia', 'C'],
      ['Which gas makes up most of the Earth\'s atmosphere?', 'Oxygen', 'Nitrogen', 'Argon', 'Carbon dioxide', 'B']
    ] },
    { name: 'World Geography', qs: [
      ['Which is the longest river in Africa?', 'Congo', 'Nile', 'Niger', 'Zambezi', 'B'],
      ['Mount Everest lies on the border of Nepal and which country?', 'India', 'Bhutan', 'China', 'Pakistan', 'C'],
      ['What is the capital city of Australia?', 'Sydney', 'Melbourne', 'Canberra', 'Perth', 'C'],
      ['Which is the largest country in the world by area?', 'Canada', 'China', 'United States', 'Russia', 'D'],
      ['Which is the largest hot desert in the world?', 'Gobi', 'Sahara', 'Kalahari', 'Arabian', 'B'],
      ['In which ocean does Sri Lanka lie?', 'Atlantic Ocean', 'Indian Ocean', 'Pacific Ocean', 'Arctic Ocean', 'B'],
      ['In which country is the city of Marrakech?', 'Egypt', 'Morocco', 'Tunisia', 'Algeria', 'B'],
      ['Which is the smallest country in the world?', 'Monaco', 'Malta', 'Vatican City', 'San Marino', 'C'],
      ['The Amazon rainforest is mostly located in which country?', 'Peru', 'Colombia', 'Brazil', 'Venezuela', 'C'],
      ['Which strait separates Europe from Africa at its narrowest point?', 'Bosphorus', 'Gibraltar', 'Hormuz', 'Malacca', 'B']
    ] },
    { name: 'History & Culture', qs: [
      ['Who painted the Mona Lisa?', 'Michelangelo', 'Raphael', 'Leonardo da Vinci', 'Vincent van Gogh', 'C'],
      ['In which year did World War II end?', '1943', '1944', '1945', '1946', 'C'],
      ['Which ancient civilisation built the pyramids of Giza?', 'Romans', 'Egyptians', 'Greeks', 'Mayans', 'B'],
      ['Who was the first person to walk on the Moon?', 'Buzz Aldrin', 'Yuri Gagarin', 'Neil Armstrong', 'Michael Collins', 'C'],
      ['Which structure was built to help defend ancient China from northern invasions?', 'The Great Wall', 'Hadrian\'s Wall', 'The Forbidden City', 'The Silk Road', 'A'],
      ['Who wrote the play "Romeo and Juliet"?', 'Charles Dickens', 'William Shakespeare', 'Jane Austen', 'Mark Twain', 'B'],
      ['Which festival is known as the "Festival of Lights" in India?', 'Holi', 'Diwali', 'Eid', 'Navratri', 'B'],
      ['In which country did the ancient Olympic Games originate?', 'Italy', 'Greece', 'Egypt', 'France', 'B'],
      ['Which scientist is famously linked to a falling apple and the theory of gravity?', 'Galileo Galilei', 'Isaac Newton', 'Albert Einstein', 'Johannes Kepler', 'B'],
      ['In which Indian city is the Taj Mahal located?', 'Delhi', 'Jaipur', 'Agra', 'Mumbai', 'C']
    ] },
    { name: 'Sports & Technology', qs: [
      ['How many players from one team are on the pitch in a football (soccer) match?', '9', '10', '11', '12', 'C'],
      ['In which sport would you perform a slam dunk?', 'Volleyball', 'Basketball', 'Tennis', 'Cricket', 'B'],
      ['How many rings are there on the Olympic flag?', '4', '5', '6', '7', 'B'],
      ['How many players are in a cricket fielding side on the field?', '9', '10', '11', '12', 'C'],
      ['What does "CPU" stand for?', 'Central Processing Unit', 'Computer Power Unit', 'Central Program Utility', 'Core Processing Update', 'A'],
      ['Which company develops the Android operating system?', 'Microsoft', 'Google', 'Apple', 'Nokia', 'B'],
      ['What does "WWW" stand for in a web address?', 'World Wide Web', 'World Web Width', 'Wide World Web', 'Web World Wide', 'A'],
      ['In tennis, what is a score of zero called?', 'Nil', 'Love', 'Zero', 'Duck', 'B'],
      ['How many minutes does a standard football match last, excluding extra time?', '80', '90', '100', '120', 'B'],
      ['Which of these is a programming language?', 'Python', 'Granite', 'Falcon', 'Marble', 'A']
    ] }
  ]
};
